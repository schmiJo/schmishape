import { build, checksReached, enginesFor, madeFrom, matedBy, supposedWorld, supposing, type Built } from '../ai/whatif';
import { findOut, NotNow, standOf, Stopped, type World } from '../checks/kinds';
import type { CheckData, CheckKind, Verdict } from '../checks/model';
import type { Shown } from '../checks/store';
import { Bench } from '../engine/bench';
import { Engine, EngineCrash } from '../engine/client';
import { tidyError } from '../store/doc';
import { activeTab, tabById, tabDocumentText, type Tab } from '../store/tabs';
import { sharedByName, type Value } from '../store/variables';
import { PICKS, MOST_DIMS, run, Search, stepFor, type Outcome } from './search';

/**
 * Goal in, variants out: tries values of some variables on copies of the document, by what `whatIf` is made of, and keeps
 * those with which everything can be built and every check holds. The document isn't touched, and only values change,
 * never shapes. Nothing here knows of strength, so whatever is to be light ends at the thinnest its checks and ranges allow.
 */

/** A variable that may change, and how far. */
export interface Free { name: string; least: number; most: number; whole: boolean }
/** One number to make small or large: of a tab, or one part of it, or what a check measures, by its key. */
export type Measured = { what: 'volume' | 'mass' | 'size'; tab: string; body?: string; along?: 0 | 1 | 2 } | { what: 'check'; check: string };
export type Goal = { make: 'least' | 'most' } & Measured;
/** A check as it came out. `later` is one that can't be looked at on a copy, and `left` one that wasn't, as others had broken. */
export interface Held { key: string; name: string; tab: string; state: Verdict['state'] | 'later' | 'left'; now?: string; why?: string; by?: number }
/** How some values came out. `wrong` is what can't be built or can't hold, before any check. */
export interface Judged extends Outcome { values: Record<string, Value>; wrong: string | null; checks: Held[] }

export interface Answer {
  /** What there is now, by the same measure. */
  now: Judged;
  picks: Judged[];
  tried: number;
  holding: number;
  /** Tried, with checks that can't be told. */
  unsure: number;
  /** Tried, with something that can't be built or can't hold. */
  failing: number;
  /** Whether it ended by itself: there was nothing left to try, or enough was. */
  ended: 'all' | 'tries' | 'stopped';
  /** What stood in the way, how often of the times it was looked at, and the nearest any came to it. The most often first. */
  blocks: { name: string; tab: string; times: number; looked: number; /** It came out as far off whatever the values. */ same: boolean; closest: string; values: Record<string, Value> }[];
  /** The one that came nearest to holding, if none does. */
  nearest: Judged | null;
}

/** How many are worked out at a time. It's the same on any computer, so that the search goes the same way. */
const AT_ONCE = 3;
/** So many are enough: what's gained after that is a hair. */
export const triesFor = (n: number) => 40 + 30 * n;
/** Parts built from the same text again are kept for so many texts, as a variable often leaves some Part Studios alone. */
const KEPT = 24;
/** How long one may take before it's given up, at least, in ms. */
const PATIENT = 20_000;

/** What costs little first, so that what's more work is only done for what gets through that. */
const COST: Record<CheckKind, number> = { measure: 0, size: 0, volume: 0, mass: 0, wall: 1, gap: 2, collisions: 3 };
const costOf = (tab: Tab | undefined, kind: CheckKind) => Math.max(COST[kind], tab?.kind === 'assembly' ? 2 : 0);

/** The document's words and numbers alone, to tell if it has changed. */
export type Signed = () => string;

class TooLong extends Error {}

export class Finder {
  private search!: Search<Judged>;
  private bench!: Bench;
  private asker: Engine | null = null;
  private built = new Map<string, Promise<Built>>();
  /** The Part Studios these variables reach, and the assemblies and checks they do. */
  private studios: Tab[] = [];
  private assemblies: Tab[] = [];
  private checks: Shown[] = [];
  private now!: Judged;
  /** What can't hold now either, by assembly. */
  private wrongNow = new Map<string, Set<string>>();
  private open: number[][] = [];
  private ended: Answer['ended'] = 'stopped';
  private signature: string;
  private stopping = false;
  private spent: number[] = [];

  private constructor(readonly goal: Goal, readonly free: Free[], private of: Tab | undefined, private signed: Signed) { this.signature = signed(); }

  /** Works out how it is now, and refuses what can't be searched, in words. */
  static async start(goal: Goal, free: Free[], signed: Signed, of: Tab | undefined = activeTab(), signal?: AbortSignal): Promise<Finder> {
    const f = new Finder(goal, free, of, signed), stop = () => f.stop();
    signal?.throwIfAborted();
    signal?.addEventListener('abort', stop);
    try {
      await f.prepare(signal);
      return f;
    } catch (e) {
      f.stop();
      signal?.throwIfAborted();
      throw e;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  }

  private async prepare(signal?: AbortSignal) {
    const { free, goal } = this;
    if (!free.length) throw new Error('Free at least one variable.');
    if (free.length > MOST_DIMS) throw new Error(`Free ${MOST_DIMS} variables at most. With more there are too many to try.`);
    for (const { name, least, most, whole } of free) {
      if (!(Number.isFinite(least) && Number.isFinite(most) && least < most)) throw new Error(`${name} needs a least that’s below its most.`);
      if (whole && !(Number.isInteger(least) && Number.isInteger(most))) throw new Error(`${name} takes whole numbers, so its least and most have to be whole.`);
    }
    // Both ends of every range reach whatever can be reached.
    const studios = new Set<string>(), names = new Set<string>();
    for (const end of ['least', 'most'] as const) {
      const s = await supposing(Object.fromEntries(free.map((x) => [x.name, x[end]])), this.of);
      if (s.heavy.length) throw new Error(`${s.heavy[0].name} would change too, and its large import takes minutes to build each time.`);
      for (const { t } of s.changed) studios.add(t.id);
      for (const n of Object.keys(s.took)) names.add(n);
    }
    this.studios = [...studios].map((id) => tabById(id)!);
    this.assemblies = madeFrom(studios, matedBy(names)).filter((t) => t.kind === 'assembly');
    this.checks = checksReached(studios, names).sort((a, b) => costOf(a.tab, a.check.kind) - costOf(b.tab, b.check.kind));
    const c = goal.what === 'check' ? this.checks.find((x) => x.key === goal.check) : undefined;
    if (goal.what === 'check' ? !c : ![...this.studios, ...this.assemblies].some((t) => t.id === goal.tab)) throw new Error('None of these variables changes what’s to get better.');
    if (c?.check.over) throw new Error(`${c.check.name} is over a travel, which can only be looked at in the open assembly.`);
    if (c && (c.check.kind === 'size' || c.check.kind === 'collisions')) throw new Error(`${c.check.name} has no one number to go by.${c.check.kind === 'size' ? ' Take a size along X, Y or Z instead.' : ''}`);

    signal?.throwIfAborted();
    this.engines();
    this.now = await this.judge({}, true);
    if (this.stopping) throw new Stopped();
    if (this.now.goal === null && !this.now.wrong) throw new Error(this.goalWhy || 'What’s to get better can’t be measured now.');
    const dims = free.map(({ least, most, whole }) => ({ least, most, whole, step: whole ? 1 : stepFor(least, most) }));
    this.search = new Search(dims, goal.make === 'most');
    const at = free.map((x) => this.valueNow(x.name));
    if (at.every((v, i) => v >= dims[i].least && v <= dims[i].most)) this.search.tell(at, this.now);
  }
  /** What a variable comes to now. The Part Studio's own win over shared ones. */
  valueNow(name: string): number {
    const p = this.of?.kind === 'part-studio' ? (JSON.parse(tabDocumentText(this.of.id) || '{}').parameters ?? []).find((x: any) => x.name === name) : undefined;
    return typeof p?.value === 'number' ? p.value : sharedByName(name)?.now ?? NaN;
  }
  private goalWhy = '';

  /** Searches for so long, or on from where it was. `told` hears of each one that's done. */
  async go(ms: number, told: () => void = () => {}): Promise<void> {
    const until = performance.now() + ms, usual = () => { const t = [...this.spent].sort((a, b) => a - b); return t.length ? t[t.length >> 1] : 0; };
    if (this.stopping) this.engines();
    const same = () => { if (this.signed() !== this.signature) throw new Error('The document has changed, so the search was stopped.'); };
    // What's under way when the time is up may finish, if that isn't long.
    const over = () => this.stopping || performance.now() + usual() / 2 > until;
    const late = setTimeout(() => this.stop(), ms + 3000);
    try {
      const { left, ended } = await run(this.search, async (list) => {
        same();
        const found = await Promise.all(list.map(async (at) => {
          const since = performance.now(), r = await this.judge(Object.fromEntries(this.free.map((x, i) => [x.name, at[i]])));
          if (r) this.spent.push(performance.now() - since);
          return this.stopping ? null : r;
        }));
        same();
        told();
        return found;
      }, { tries: triesFor(this.free.length), at_once: AT_ONCE, over }, this.open);
      this.open = left;
      this.ended = ended;
    } finally {
      clearTimeout(late);
      // Its engines take memory, and are made again if it goes on.
      this.stop();
      this.built.clear();
    }
  }
  /** Ends it at once, with what's found so far. It can go on later. */
  stop() {
    this.stopping = true;
    this.bench?.dispose();
    this.asker?.dispose();
    this.asker = null;
  }
  private engines() {
    this.built.clear();
    this.bench = new Bench(enginesFor(Array(AT_ONCE).fill('').flatMap(() => this.studios.map((t) => tabDocumentText(t.id) ?? ''))));
    this.stopping = false;
  }

  /** One text of a Part Studio built, or being built. One that has a failure isn't read to the end. */
  private builtOf(tab: Tab, text: string): Promise<Built> {
    const key = `${tab.id} ${text}`, was = this.built.get(key);
    if (was) {
      this.built.delete(key);
      this.built.set(key, was);
      return was;
    }
    const longest = Math.max(PATIENT, 10 * Math.max(0, ...this.spent.slice(-9)));
    const now = this.bench.use(tab.id, async (p) => {
      let slow = false;
      const late = setTimeout(() => { slow = true; p.engine.dispose(); }, longest);
      try {
        return await build(p.engine, text, true);
      } catch (e) {
        if (slow) throw new TooLong(`${tab.name} took longer than ${Math.round(longest / 1000)} s to build, so it was given up.`);
        throw e;
      } finally {
        clearTimeout(late);
        if (slow && !this.stopping) p.again();
      }
    });
    now.catch(() => {});
    this.built.set(key, now);
    if (this.built.size > Math.max(KEPT, 2 * AT_ONCE * this.studios.length)) this.built.delete(this.built.keys().next().value!);
    return now;
  }

  /** Works out some values. With `whole` it looks at everything, and otherwise it leaves off once something is broken. */
  private async judge(values: Record<string, Value>, whole = false): Promise<Judged> {
    const out: Judged = { values, goal: null, off: 0, doubts: 0, wrong: null, checks: [], room: [] };
    const { goal, checks } = this;
    const fail = (why: string): Judged => ({ ...out, off: Infinity, wrong: why, checks: checks.map((c) => ({ key: c.key, name: c.check.name, tab: c.tab.name, state: 'left' })) });
    let s: Awaited<ReturnType<typeof supposing>>;
    try {
      s = await supposing(values, this.of);
    } catch (e) {
      return fail((e as Error).message);
    }
    const bad = s.changed.find((x) => x.wrong);
    if (bad) return fail(`In ${bad.t.name}: ${bad.wrong}`);
    const texts = new Map(this.studios.map((t) => [t.id, s.changed.find((x) => x.t === t || x.t.id === t.id)?.after ?? tabDocumentText(t.id)!]));
    const parts = new Map<string, Built['studio']>();
    try {
      await Promise.all(this.studios.map(async (t) => {
        const b = await this.builtOf(t, texts.get(t.id)!), [first] = b.failed;
        if (first) throw new Error(`f${first[0]} ${first[1].name} in ${t.name} can’t be built. ${first[1].why}`);
        parts.set(t.id, b.studio);
      }));
    } catch (e) {
      return fail(e instanceof EngineCrash ? 'The kernel crashed on it.' : tidyError((e as Error).message));
    }
    const w = supposedWorld(s.next, (id) => texts.get(id), parts, () => this.stopping, () => (this.asker ??= new Engine()));
    try {
      const found = await this.hold(w, checks, whole);
      Object.assign(out, found.sums);
      out.checks = found.checks;
      // The number is worth having for one that's broken too, where it costs nothing more.
      const cheap = goal.what !== 'check' && tabById(goal.tab)?.kind === 'part-studio';
      if (whole || !out.off || cheap) out.goal = await this.measure(w, found.verdicts);
      // Mates that can't hold with these values, though they do now.
      if (whole || !out.off) for (const t of this.assemblies) {
        const { failures, gone, names, data } = await standOf(w, t.id), wrong = new Map([...failures, ...gone.map((id) => [id, 'Its part would be gone.'] as const)]);
        if (whole) this.wrongNow.set(t.id, new Set(wrong.keys()));
        const [first] = [...wrong].filter(([id]) => !this.wrongNow.get(t.id)?.has(id));
        if (first) return { ...out, off: Infinity, wrong: `${[...data.mates, ...(data.groups ?? []), ...(data.relations ?? []), ...(data.patterns ?? [])].find((m) => m.id === first[0])?.name ?? names.get(first[0]) ?? first[0]} in ${t.name} can’t hold. ${first[1]}` };
      }
      return out;
    } catch (e) {
      if (this.stopping) return out;
      if (e instanceof EngineCrash) { this.asker?.dispose(); this.asker = null; }
      return fail(e instanceof EngineCrash ? 'The kernel crashed on it.' : (e as Error).message);
    }
  }

  private async hold(w: World, checks: Shown[], whole: boolean) {
    const out: Held[] = [], verdicts = new Map<string, Verdict>(), room: (number | null)[] = [];
    let off = 0, doubts = 0, broken = 0, cost = -1;
    for (const c of checks) {
      const now = costOf(c.tab, c.check.kind), about = { key: c.key, name: c.check.name, tab: c.tab.name };
      if (!whole && broken && now > cost) {
        out.push({ ...about, state: 'left' });
        room.push(null);
        continue;
      }
      cost = now;
      try {
        const v = await findOut(w, c.tab.id, c.check);
        verdicts.set(c.key, v);
        out.push({ ...about, state: v.state, now: v.now, why: v.why, by: v.by });
        room.push(v.state === 'broken' ? -(v.by ?? 1) : Number.isFinite(v.room) ? v.room! : v.state === 'holds' ? 1 : null);
        if (v.state === 'unsure') doubts++;
        if (v.state === 'broken') { broken++; off += Math.min(2, v.by ?? 1); }
      } catch (e) {
        if (!(e instanceof NotNow)) throw e;
        out.push({ ...about, state: 'later', why: 'A travel can only be looked at in the open assembly.' });
        room.push(null);
        doubts++;
      }
    }
    // One that got as far as the dear ones is nearer than one that didn't.
    if (out.some((x) => x.state === 'left')) off += 3;
    return { checks: out, verdicts, sums: { off, doubts, room } };
  }

  /** The number that's to get better, or null if it can't be told. */
  private async measure(w: World, verdicts: Map<string, Verdict>): Promise<number | null> {
    const { goal } = this, middle = (v?: { least: number; most: number }) => { const x = v ? (v.least + v.most) / 2 : NaN; return Number.isFinite(x) ? x : null; };
    if (goal.what === 'check') { const v = verdicts.get(goal.check); this.goalWhy = v?.why ?? ''; return middle(v?.value); }
    // Asked as a check without limits, so that it's the same number a check would give.
    const c: CheckData = { id: 'goal', name: 'Goal', kind: goal.what, ...(goal.body ? { body: goal.body } : {}) }, v = await findOut(w, goal.tab, c);
    this.goalWhy = v.why ?? '';
    return middle(goal.what === 'size' ? v.sizes?.[goal.along ?? 0] : v.value);
  }

  /** How far it's got: how many are tried, how many hold for sure, and the best number so far. */
  get far() {
    const all = this.search.tried.map((t) => t.out).filter((o) => o !== this.now), good = all.filter((o) => !o.off && !o.doubts);
    return { tried: all.length, holding: good.length, best: [...good].sort(this.search.order)[0]?.goal ?? null };
  }
  answer(): Answer {
    const { now, search } = this, all = search.tried.map((t) => t.out).filter((o) => o !== now);
    const good = !now.wrong && !now.off, better = (o: Judged) => o.goal !== null && now.goal !== null && (this.goal.make === 'least' ? o.goal < now.goal : o.goal > now.goal);
    // Where what there is now breaks something, one that holds is worth having though its number is worse, but no more than three are filled up with those.
    const picks = search.picks(good ? now.goal : null).map((t) => t.out).filter((o) => o !== now).filter((o, i) => good || i < PICKS.least || better(o));
    const blocks = new Map<string, { name: string; tab: string; times: number; looked: number; by: number; far: number; closest: string; values: Record<string, Value> }>();
    for (const o of all) for (const x of o.wrong ? [{ key: o.wrong.replace(/\d[\d.]*/g, ''), name: '', tab: '', by: 1, why: o.wrong }] : o.checks.filter((c) => c.state === 'broken')) {
      const b = blocks.get(x.key) ?? { name: x.name, tab: x.tab, times: 0, looked: o.wrong ? all.length : all.filter((y) => y.checks.some((c) => c.key === x.key && c.state !== 'left')).length, by: Infinity, far: 0, closest: '', values: {} };
      b.times++;
      b.far = Math.max(b.far, x.by ?? Infinity);
      if ((x.by ?? 1) < b.by) Object.assign(b, { by: x.by ?? 1, closest: x.why ?? '', values: o.values });
      blocks.set(x.key, b);
    }
    return {
      now, picks, tried: all.length, ended: this.ended,
      holding: all.filter((o) => !o.off && !o.doubts).length, unsure: all.filter((o) => !o.off && o.doubts).length, failing: all.filter((o) => o.wrong).length,
      blocks: [...blocks.values()].sort((a, b) => b.times - a.times).map(({ by, far, ...b }) => ({ ...b, same: !!b.name && b.times === b.looked && b.times >= 8 && Number.isFinite(far) && far - by <= 0.05 * far })),
      nearest: picks.length ? null : [...all].filter((o) => !o.wrong).sort(search.order)[0] ?? null,
    };
  }
}
