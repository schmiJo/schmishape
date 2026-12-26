import { createSignal } from 'solid-js';
import { assemblyOf } from '../assembly/source';
import { asm, partOf } from '../assembly/store';
import { checks } from '../checks/store';
import { hasMass } from '../features/mass';
import { partLabel } from '../features/words';
import { documentSigned, openPreview, previewOpen, rows, search, searching, workOutToo } from '../preview/store';
import { num } from '../preview/words';
import { mesh, partLooks } from '../store/doc';
import { activeTab, inAssembly, tabById, type Tab } from '../store/tabs';
import { Finder, type Answer, type Free, type Judged, type Measured } from './find';

/** Finding variants in the preview's panel: its sliders are what's free, and their ends how far. */

/** What can be made least or most. `unit` is how its number is told. */
export interface Choice { key: string; group: string; label: string; goal: Measured; unit: string }

export const [finding, setFinding] = createSignal(false);
export const [make, setMake] = createSignal<'least' | 'most'>('least');
export const [picked, setPicked] = createSignal('');
export const [seconds, setSeconds] = createSignal(60);
export const [far, setFar] = createSignal<{ tried: number; holding: number; best: number | null; since: number; ms: number; ready: boolean } | null>(null);
/** What the last search came to, with what was asked, as that can be changed after it. */
export interface Found extends Answer { asked: string; choice: Choice; make: 'least' | 'most'; free: Free[]; spent: number }
export const [found, setFound] = createSignal<Found | null>(null);
export const [failed, setFailed] = createSignal('');
/** The sliders make room for what was found, until they're asked for. */
export const [foldedUp, setFoldedUp] = createSignal(false);
export const slidersHidden = () => finding() && !!found()?.picks.length && foldedUp();

const TERMS = [['volume', 'Volume', ' mm³'], ['mass', 'Mass', ' g']] as const;
const LISTED = 12;
/** The unit a check's own words have after its number, such as mm or °. */
const unitOf = (now?: string) => /[\d.]+(?: ± [\d.]+)?(\D*)$/.exec(now ?? '')?.[1] ?? '';

/** What there is to choose from in the open tab. Mass only where every part has a material or a mass of its own. */
export function choices(): Choice[] {
  const t = activeTab(), out: Choice[] = [];
  if (!t || t.kind === 'drawing' || t.kind === 'folder') return out;
  const add = (group: string, tab: Tab, of: string, known: boolean, body?: string) => {
    for (const [what, word, unit] of TERMS) if (what !== 'mass' || known) out.push({ key: `${what}:${tab.id}:${body ?? ''}`, group, label: `${word} of ${of}`, goal: { what, tab: tab.id, ...(body ? { body } : {}) }, unit });
  };
  const parts = (mesh()?.parts ?? []).filter((p) => !p.sheet), looks = partLooks();
  add(t.name, t, t.name, inAssembly() ? asm().instances.length > 0 && asm().instances.every((i) => hasMass(partOf(i))) : parts.length > 0 && parts.every((p) => hasMass(looks[p.name])));
  for (const along of [0, 1, 2] as const) out.push({ key: `size:${t.id}:${along}`, group: t.name, label: `Size of ${t.name} along ${'XYZ'[along]}`, goal: { what: 'size', tab: t.id, along }, unit: ' mm' });
  if (inAssembly()) for (const id of [...new Set(assemblyOf(t.id).instances.map((i) => i.tab))].slice(0, LISTED)) {
    const from = tabById(id), of = asm().instances.filter((i) => i.tab === id);
    if (from) add('Its Part Studios', from, from.name, of.every((i) => hasMass(partOf(i))));
  } else if (parts.length > 1) for (const p of parts.slice(0, LISTED)) add('Its parts', t, partLabel(mesh()!.parts, p.name, looks), hasMass(looks[p.name]), p.name);
  for (const c of checks()) if (c.check.kind !== 'size' && c.check.kind !== 'collisions' && !c.check.over) out.push({ key: `check:${c.key}`, group: 'What a check measures', label: c.check.name, goal: { what: 'check', check: c.key }, unit: unitOf(c.verdict?.now) });
  return out;
}
export const choice = () => { const all = choices(); return all.find((c) => c.key === picked()) ?? all[0]; };
export const freeNow = (): Free[] => rows().map((r) => ({ name: r.name, least: r.lo, most: r.hi, whole: !!r.whole }));
const asking = () => JSON.stringify([make(), choice()?.key, freeNow(), activeTab()?.id]);
/** Whether the last search can go on, as what's asked is still the same and it ended early. */
export const canGoOn = () => found()?.ended === 'stopped' && found()!.asked === asking() && !!finder;

let finder: Finder | null = null;
let stopNow: AbortController | null = null;
let signature = '';
export function startFinding() {
  if (!previewOpen()) openPreview();
  if (previewOpen()) setFinding(true);
}
export const stopSearch = () => { stopNow?.abort(); finder?.stop(); };
/** Lets go of everything, as the preview has closed or what it was about is gone. */
export function forget(why = '') {
  stopSearch();
  finder = null;
  setFound(null);
  setFar(null);
  setFailed(why);
}
export function closeFinding() {
  forget();
  setFinding(false);
}
/** Lets go of what was found when the document isn't what it was found in, or a variable it's of is gone. */
export function keepUp() {
  if (searching()) return;
  if (found() && documentSigned() !== signature) forget('The document has changed since the variants were found.');
  else if (found()?.free.some((f) => !rows().some((r) => r.name === f.name))) forget();
}

export async function findVariants() {
  const to = choice(), free = freeNow(), of = activeTab();
  if (searching() || !to || !free.length || !of) return;
  const mine = (stopNow = new AbortController()), more = canGoOn(), before = more ? found()!.spent : 0, asked = asking(), since = performance.now(), ms = seconds() * 1000, how = make();
  if (!more) { finder = null; setFound(null); }
  setFailed('');
  setFar({ tried: 0, holding: 0, best: null, since, ms, ready: false });
  search(true);
  try {
    if (!more) signature = documentSigned();
    const f = (finder ??= await Finder.start({ make: how, ...to.goal }, free, documentSigned, of, mine.signal));
    const tell = () => { if (!mine.signal.aborted) setFar({ ...f.far, since, ms, ready: true }); };
    tell();
    if (!mine.signal.aborted) await f.go(ms, tell);
    if (finder !== f) return;
    const a = f.answer();
    setFoldedUp(true);
    setFound({ ...a, asked, choice: to, make: how, free, spent: before + performance.now() - since });
    workOutToo(a.picks.map((p) => p.values as Record<string, number>));
  } catch (e) {
    // Stopped before there was anything to tell, there's nothing to say.
    if (!mine.signal.aborted) setFailed((e as Error).message);
    finder = null;
  } finally {
    if (stopNow === mine) { stopNow = null; setFar(null); }
    search(false);
  }
}

export const said = (v: number | null, unit: string) => (v === null ? 'can’t be told' : `${num(v)}${unit}`);
/** How much more or less than now, such as −23 %. */
export function change(v: number | null, now: number | null) {
  if (v === null || !now) return '';
  const by = ((v - now) / Math.abs(now)) * 100;
  return Math.abs(by) < 0.05 ? 'as now' : `${by < 0 ? '−' : '+'}${Math.abs(by) < 9.95 ? Math.abs(by).toFixed(1) : Math.round(Math.abs(by))} %`;
}
/** Its checks in a few words, and the worst of what they came to. */
export function checksOf(j: Judged): { state: 'holds' | 'broken' | 'unsure' | null; words: string; tip: string } {
  const n = (s: string[]) => j.checks.filter((c) => s.includes(c.state)), broken = n(['broken']), open = n(['unsure', 'later', 'left']);
  const tip = [...(j.wrong ? [j.wrong] : []), ...j.checks.map((c) => `${c.name}: ${c.state === 'holds' ? c.now ?? 'holds' : c.why ?? 'not looked at'}`)].join('\n');
  if (j.wrong) return { state: 'broken', words: 'doesn’t build', tip };
  if (broken.length) return { state: 'broken', words: `${broken.length} broken`, tip };
  if (open.length) return { state: 'unsure', words: `${open.length} not known`, tip };
  return { state: j.checks.length ? 'holds' : null, words: j.checks.length ? `${j.checks.length} ${j.checks.length === 1 ? 'holds' : 'hold'}` : 'no checks', tip };
}
/** The values of the best one that ended where their range does. */
export const atEnds = (a: Answer, free: Free[]) => free.flatMap((f) => { const v = a.picks[0]?.values[f.name]; return v === f.least ? [`${f.name} is at its least, ${num(f.least)}`] : v === f.most ? [`${f.name} is at its most, ${num(f.most)}`] : []; });
const valuesOf = (v: Record<string, unknown>) => Object.entries(v).map(([k, x]) => `${k} ${typeof x === 'number' ? num(x) : x}`).join(', ');
/** Why nothing holds: what stood in the way, and how close it came. */
export function inTheWay(a: Answer): string[] {
  const all = a.tried;
  if (!all) return ['Nothing could be tried in the time there was.'];
  return a.blocks.slice(0, 3).map((b) => (b.same
    ? `${b.name} was broken all ${b.looked} times it was looked at, and by as much each time, so none of these variables seems to change it: ${b.closest.charAt(0).toLowerCase()}${b.closest.slice(1)}`
    : b.name
    ? `${b.name} was broken ${b.times === b.looked ? (b.looked === 1 ? 'the one time' : `all ${b.looked} times`) : `${b.times} of the ${b.looked} times`} it was looked at. The closest was with ${valuesOf(b.values)}: ${b.closest.charAt(0).toLowerCase()}${b.closest.slice(1)}`
    : `In ${b.times === all ? `all ${all}` : `${b.times} of ${all}`}: ${b.closest}`));
}
