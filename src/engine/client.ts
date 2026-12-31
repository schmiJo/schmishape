import type { PlacedView } from '../drawing/place';
import type { V3 } from '../viewport/math';
import { BIG_TEXT, blobsFor, textHashes, wholeHashes } from './blobs';
import { dropBuilt, findBuilt, keepBuilt } from './built';
import { coresToTell, onCores } from './cores';
import { fasterVolumes } from './measuring';
import wasmUrl from './engine.wasm?url';
import { NativeKernel, type Kernel } from './native';
import { ENGINE_BUILD, giveUpNative, nativeIsBack, nativePort, portToTry, setInWasm, type Reply } from './place';
import { ANSWERS_ROOM, answersOf, dropSteps, findList, isAnswers, keepList, keepStep, knownSteps, neverStep, onStepRoom, printsOf, stepBytes, stepSettings, tidySteps } from './steps';

/** The kernel, compiled once for every engine: compiling it again for each took a moment and a core. The frame of src/documents/apart.ts is given the page's. */
let compiled: Promise<WebAssembly.Module> | null = (globalThis as any).schmishapeKernel ?? null;
export function kernelModule(): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compileStreaming(fetch(wasmUrl))
    // Served as something other than application/wasm, it can't be compiled as it arrives.
    .catch(() => fetch(wasmUrl).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)))
    .catch((e) => {
      compiled = null;
      throw e;
    });
  return compiled;
}

export interface ToolResult {
  ok: boolean;
  text: string;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
  /** It was broken off as it was built, as something else was wanted by then. The change is made, and is built with the next one. */
  broken?: boolean;
}

/** A call that changes nothing was broken off, so there's no answer. */
export class BrokenOff extends Error {}

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  faceIds: Uint32Array;
  indices: Uint32Array;
  segments: Float32Array;
  segmentIds: Uint32Array;
  faces: number;
  edges: number;
  /** Each separate solid, by index into the faces and edges above. */
  /** Each body, by the kernel's name for it, such as f3 or f3.2. A sheet is a surface, with no inside. */
  parts: { name: string; label?: string; color?: string; tint?: string; /** What the engine calls this body where it stands, to ask for a finer mesh of it. It keeps that while it stays the same. */ shape?: string; sheet: boolean; faces: number[]; edges: number[] }[];
  min: V3;
  max: V3;
  error?: string;
}

/** One body, finer than in the whole model's mesh. Its faces and edges are numbered from its own first. */
export type FineMesh = Pick<MeshData, 'positions' | 'normals' | 'faceIds' | 'indices' | 'segments' | 'segmentIds'>;

/** A drawing as the engine writes it: SVG or DXF text, or a PDF's or PNG's bytes in base64. */
export type DrawingResult =
  | { ok: true; data: string; scale: string; width: number; height: number; notes: string[]; /** Said of dimensions that are drawn. */ warnings?: { dimension: number; text: string }[]; /** What each dimension measures, unrounded: a chamfer's length and degrees, and each of an ordinate's. An older engine doesn't say. */ values?: { dimension: number; values: number[] }[]; /** Where each view went. An engine from before it was passed on has none. */ views?: PlacedView[]; /** Where the corners and circles' middles of a sheet metal part laid flat are, if a view is of that. */ flat_places?: V3[] }
  | { ok: false; error: string };

export interface AssemblyResult {
  ok: boolean;
  error?: string;
  data?: string;
  /** Pairs of uses, by their place in the list. */
  found?: { a: number; b: number; volume: number; off_by?: number }[];
  unknown?: { a: number; b: number; why: string }[];
  parts?: { volume: number; area: number }[];
  /** For each pair asked about. The true distance is `distance` if it's exact, and otherwise between `at_least` and that. */
  distances?: Distance[];
}
export type Distance = { distance: number; from: V3; to: V3; exact: boolean; at_least: number } | { why: string };

/** What rebuilds, and can leave out the volumes. */
const LEAVES_VOLUMES = new Set(['rebuild', 'document_open', 'document_edit', 'parameter_set', 'feature_add', 'feature_edit', 'feature_suppress', 'feature_delete', 'feature_move', 'bend_edit']);

/** The kernel panicked, or was stopped. The instance is gone, and so is its document. */
export class EngineCrash extends Error {}

/** How far the kernel has got with a long call: a STEP import's `parsing` (bytes), `solids`, `rebuild` (features) and `measuring` (bodies). */
export interface Progress {
  feature?: number;
  stage: string;
  done: number;
  total: number;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/** An import from a text at least this long is worth keeping built: a smaller one is translated again in about a second. */
const WORTH_KEEPING = 1e6;
/** How long an engine has to have nothing to do before what it built is taken out, which takes it a moment. */
const KEEP_AFTER = 1500;
/** Kept imports being opened right now. One still here crashed the kernel, so it isn't tried again. */
const trying = new Set<string>();
/** Taking an import out crashed the kernel, which loses what was built. It isn't tried again on this visit. */
let keepingFailed = false;
/** The same of a slow step, or there's no room to keep them. */
let stepsFailed = false;
/** The program and the browser's engine each have their own steps, which don't fit the other. */
const buildName = (native: boolean) => `${ENGINE_BUILD.slice(0, 20)}${native ? 'n' : 'w'}`;
const BUILDS = [buildName(true), buildName(false)];

/** When the person last did something, as nothing of an engine's own accord should be in their way. */
let touched = -Infinity, held = false;
for (const e of ['pointerdown', 'keydown', 'wheel', 'pointerup', 'pointercancel', 'blur']) window.addEventListener(e, () => { touched = performance.now(); held = e === 'pointerdown' || (held && (e === 'keydown' || e === 'wheel')); }, { capture: true, passive: true });
/** For this long after that it isn't quiet yet. */
const HANDS_OFF = 1000;
/** Whether a mouse button is down. */
export const holding = () => held;
export const personBusy = () => held || performance.now() - touched < HANDS_OFF;

/** How many megabytes an engine may take for what its slow steps were before: the one worked in, and one kept aside. */
const EARLIER_HERE = 600, EARLIER_ASIDE = 50;

const VISIT = crypto.randomUUID().slice(0, 8);
let kernels = 0;

export class Engine {
  private worker!: Kernel;
  private next = 1;
  private pending = new Map<number, Pending>();
  ready!: Promise<void>;
  /** Ends the wait for a kernel that's done away with before it's up. */
  private unready: (e: Error) => void = () => {};
  onBusyChange: ((busy: boolean) => void) | null = null;
  /** The instance is gone with its document. Whoever holds the document has to put it back. */
  onCrash: ((message: string) => void) | null = null;
  /** Hears the kernel's progress during a call, at most once per whole percent of a stage. */
  onProgress: ((p: Progress) => void) | null = null;

  constructor() {
    this.spawn();
  }

  /** The large texts whose imports this instance has built, so nothing needs handing in for them, nor taking out. */
  private holds = new Set<string>();
  /** There may be an import built here that isn't kept yet. */
  private toKeep = false;
  private keepTimer: ReturnType<typeof setTimeout> | undefined;
  private savedVersion: Promise<number> | null = null;
  /** Whether it keeps what slow steps built for the next visit. One that only tries values out doesn't. */
  keepsSteps = false;
  private stepsTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the document last opened here is known by, and which document it's a state of, if any of its steps are kept. */
  private prints: string[] | null = null;
  private line: string | null = null;
  /** Steps handed in. One that's built all the same couldn't be read. */
  private handedIn = new Set<string>();
  /** The steps last kept, to tell when there's nothing new. */
  private keptSteps = '';
  /** Where they're kept, and how many the kernel had found then. */
  private keptAnswers = '';
  private earlier: number | null = null;
  /** Whether it measures the faster way, as a new kernel does until it's told otherwise. */
  private measuresFaster = true;
  /** Goes up with everything asked of it, but for what it does of its own accord. */
  private turn = 0;
  /** What it's asked of its own accord, which shows nowhere as being busy. */
  private aside = new Set<number>();
  /** The document being opened had its imports handed in, so it takes seconds where building them takes minutes. */
  quickOpen = false;

  private spawn() {
    this.lastMesh?.clear();
    this.holds?.clear();
    this.toKeep = false;
    this.savedVersion = null;
    clearTimeout(this.keepTimer);
    clearTimeout(this.stepsTimer);
    this.aside.clear();
    this.lent.clear();
    // Who waited for the one before would wait for ever.
    this.unready(new EngineCrash('Stopped'));
    this.ready = new Promise((resolve, reject) => { this.unready = reject; this.begin(resolve, reject); });
    // Whoever asks it something hears of it.
    this.ready.catch(() => {});
    this.emptied();
  }

  /** Which kernel this is, of all there have been, as each numbers its bodies from one. */
  id = '';

  /** The kernel is a new one, with no document. */
  private emptied() {
    this.id = `${VISIT}-${++kernels}`;
    this.prints = this.line = null;
    this.handedIn.clear();
    this.keptSteps = this.keptAnswers = '';
    this.measuresFaster = true;
    if (this.earlier !== null) this.keepEarlier(this.earlier);
  }

  /** Starts a kernel: the desktop app's own, or the one in WebAssembly where there's none. */
  private begin(resolve: () => void, reject: (e: Error) => void) {
    const ask = nativePort();
    let up = false;
    this.native = !!ask;
    this.onKind?.();
    const worker: Kernel = (this.worker = ask ? new NativeKernel(ask, ENGINE_BUILD, coresToTell()) : (new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as Kernel));
    const without = (why: string, slow: boolean) => {
      if (this.worker !== worker || this.gone) return;
      giveUpNative(why, slow);
      worker.terminate();
      this.begin(resolve, reject);
    };
    if (!ask) {
      kernelModule().then(
        (module) => worker.postMessage({ module, build: ENGINE_BUILD }),
        (e) => worker.postMessage({ moduleFailed: String(e) }),
      );
    }
    worker.onmessage = (e) => {
      const m = e.data;
      if ('ready' in m) {
        up = true;
        return resolve();
      }
      if ('failed' in m) return reject(new Error(m.failed));
      if ('unavailable' in m) return without(m.unavailable, !!m.slow);
      if ('lost' in m) return up ? this.restart(m.lost) : without(m.lost, true);
      if ('progress' in m) {
        try {
          this.onProgress?.(JSON.parse(m.progress));
        } catch {
          // A progress message is only for show.
        }
        return;
      }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      this.breakable.delete(m.id);
      this.lent.delete(m.id);
      if (!this.aside.delete(m.id) && !this.busy) this.onBusyChange?.(false);
      if (m.ok) p.resolve(m.result);
      else {
        this.emptied();
        this.onCrash?.(m.crash);
        p.reject(new EngineCrash(m.crash));
      }
    };
    worker.onerror = (e) => reject(new Error(e.message));
  }

  /** Whether the kernel is a program of the desktop app. */
  native = false;
  /** Hears that it's become one or the other. */
  onKind: (() => void) | null = null;
  private gone = false;
  /** It only measures volumes, beside the one in use. */
  measures = false;

  /** Calls under way that may be broken off. */
  private breakable = new Set<number>();
  private unwanted = false;
  /**
   * Whether what's being worked on is still wanted. Once it isn't, calls that were said to be breakable end within moments,
   * with their changes made and what's finished kept. Only the desktop app's kernel hears it: one in a worker hears nothing
   * while it's at work.
   */
  setUnwanted(unwanted: boolean) {
    if (this.unwanted === unwanted) return;
    this.unwanted = unwanted;
    if (unwanted) for (const id of this.breakable) this.breakOff(id);
  }
  /** What it's asked for others than whoever works in it, which gives way to anything else. */
  private lent = new Set<number>();
  /**
   * Asks about parts of the document it has open, for something nobody waits for: it shows nowhere as being busy, and is
   * broken off as soon as anything else is asked, or by `takeBack`. The document stays as it is. Only a native kernel can
   * be, so only that lends itself.
   */
  async lend(args: object): Promise<AssemblyResult> {
    const r = JSON.parse(await this.send<string>('assembly', { message: JSON.stringify(args) }, [], true, true, true));
    if (r.broken_off) throw new BrokenOff('It was broken off.');
    return r;
  }
  takeBack() { for (const id of this.lent) this.breakOff(id); }
  private breakOff(id: number) {
    if (this.native) this.send('break-off', { feature: id }, [], true).catch(() => {});
  }

  /** It's building something nobody has asked for yet, and gives way to whatever comes. */
  private ahead = false;
  /**
   * Builds up to a step before that's asked for, and goes `back` to where it was, all without a word. The steps it finished
   * are kept, also if something else came and it was broken off. Then it's false. Building up to a step rather than the whole
   * history never pushes out what the kernel keeps of the document as it was, which is what Cancel goes back to.
   */
  async buildAhead(upto: number, back: { upto?: number }): Promise<boolean> {
    const built = this.call('rebuild', { upto }, true).then(() => true, (e) => { if (e instanceof BrokenOff) return false; throw e; });
    // Right behind it, so that nothing asked meanwhile is answered from there.
    const returned = this.call('rebuild', back);
    this.ahead = true;
    try {
      const [whole] = await Promise.all([built, returned]);
      return whole;
    } finally {
      this.ahead = false;
    }
  }

  /** `aside` is for what it does of its own accord. */
  private send<T>(op: string, extra: object = {}, transfer: Transferable[] = [], aside = false, breakable = false, lent = false): Promise<T> {
    if (!aside) this.turn++;
    // Told now, as the two calls of building ahead come before it's set.
    const first = this.ahead && op !== 'break-off';
    return this.ready.then(
      () =>
        new Promise<T>((resolve, reject) => {
          // Its worker is gone, and would never answer.
          if (this.gone) return reject(new EngineCrash('Stopped'));
          this.tellMeasuring();
          if (first) for (const id of this.breakable) this.breakOff(id);
          const id = this.next++;
          if (aside) this.aside.add(id);
          else if (!this.busy) this.onBusyChange?.(true);
          if (!aside) this.takeBack();
          if (lent) this.lent.add(id);
          this.pending.set(id, { resolve, reject });
          this.worker.postMessage({ id, op, cores: coresToTell(), ...extra }, transfer);
          if (!breakable) return;
          this.breakable.add(id);
          if (this.unwanted) this.breakOff(id);
        }),
    );
  }

  /** Says how to measure ahead of the next thing it's asked, if that's been changed since. */
  private tellMeasuring() {
    const faster = fasterVolumes();
    if (faster === this.measuresFaster) return;
    this.measuresFaster = faster;
    const id = this.next++;
    this.aside.add(id);
    this.pending.set(id, { resolve: () => {}, reject: () => {} });
    this.worker.postMessage({ id, op: 'measuring', feature: faster ? 1 : 0, cores: coresToTell() });
  }

  /**
   * Calls a tool from the CoreShape tool layer: the same call an AI makes. Volumes can take longer than all the rest of a
   * change, so they're left out of its answer unless it's asked with `mass: true`. `mass_properties` gives them after it.
   */
  async call(name: string, args: object = {}, breakable = false): Promise<ToolResult> {
    if (LEAVES_VOLUMES.has(name) && !('mass' in args)) args = { ...args, mass: false };
    // A document the page keeps small names its large texts by hash, and they go back in with it.
    const a = args as { text?: unknown; blobs?: unknown };
    if (name === 'document_open' && typeof a.text === 'string' && !a.blobs) {
      const blobs = await blobsFor(a.text, textHashes(a.text));
      // The kernel keeps what this instance built for each feature that comes back the same, so opening it here,
      // rather than in a fresh instance, builds only what changed.
      if (blobs) args = { ...args, blobs };
    }
    const opened = name === 'document_open' && typeof a.text === 'string' ? [...textHashes(a.text), ...(await wholeHashes(a.text, WORTH_KEEPING))] : null;
    const offered = opened ? await this.offer(opened.filter((h) => !this.holds.has(h))) : [];
    const steps = opened ? await this.offerSteps(a.text as string) : null;
    let raw: string;
    this.quickOpen = offered.length > 0;
    try {
      raw = await this.send<string>('call', { message: JSON.stringify({ name, arguments: args }) }, [], false, breakable);
      offered.forEach((k) => trying.delete(k));
    } catch (e) {
      if (e instanceof EngineCrash && e.message === 'Stopped') offered.forEach((k) => trying.delete(k));
      else {
        void dropBuilt(offered);
        if (steps) void dropSteps(steps.offered);
      }
      throw e;
    } finally {
      this.quickOpen = false;
    }
    const parsed = JSON.parse(raw), broken = parsed.structuredContent?.broken_off === true;
    if (broken && !parsed.structuredContent.changed) throw new BrokenOff('It was broken off.');
    if (steps?.offered.length) {
      steps.offered.forEach((k) => this.handedIn.add(k));
      // What wasn't taken fits nothing in it. When it couldn't be opened they're gone already.
      if (!parsed.isError) this.send('step-drop', {}, [], true).catch(() => {});
    }
    if (steps && !parsed.isError) {
      this.prints = steps.prints;
      this.line = steps.line;
    }
    if (!parsed.isError) {
      const f = (args as { feature?: { type?: string; text?: unknown } }).feature;
      if (opened) {
        if (opened.some((h) => !this.holds.has(h)) && ((a.text as string).length >= WORTH_KEEPING || largestText(a.text as string) >= WORTH_KEEPING)) this.toKeep = true;
        this.holds = new Set(opened);
      } else if (name === 'document_new') this.holds.clear();
      else if (f?.type === 'import_step' && typeof f.text === 'string' && f.text.length >= WORTH_KEEPING) this.toKeep = true;
    }
    if (broken) return { ok: true, content: [], text: '', broken };
    return {
      ok: !parsed.isError,
      content: parsed.content,
      text: parsed.content.filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n'),
    };
  }

  /** Hands in what's kept of these texts' imports, for the open that follows. Gives the keys of those the kernel took. */
  private async offer(texts: string[]): Promise<string[]> {
    const taken: string[] = [];
    if (!texts.length) return taken;
    this.savedVersion ??= this.send<number>('saved-version');
    for await (const { key, bytes } of findBuilt(texts, await this.savedVersion, trying)) {
      trying.add(key);
      const r = JSON.parse(await this.send<string>('saved-offer', { bytes }, [bytes.buffer]).catch((e) => {
        if (e instanceof EngineCrash && e.message === 'Stopped') trying.delete(key);
        throw e;
      }));
      if (r.ok) taken.push(key);
      else {
        trying.delete(key);
        await dropBuilt([key]);
      }
    }
    return taken;
  }

  /**
   * Hands in the slow steps kept of this document, for the open that follows. Not if a state of it is open here: the
   * kernel has what's the same of that. Gives what it's known by, and the keys of those handed in.
   */
  private async offerSteps(text: string): Promise<{ prints: string[] | null; line: string | null; offered: string[] }> {
    const prints = printsOf(text)?.prints ?? null, offered: string[] = [];
    if (!prints) return { prints, line: null, offered };
    if (this.prints) {
      const had = new Set(this.prints), same = prints.filter((p) => had.has(p)).length;
      if (same >= stepSettings.alike * Math.max(had.size, prints.length)) return { prints, line: this.line, offered };
    }
    await this.ready;
    const list = await findList(text, buildName(this.native));
    if (!list) return { prints, line: null, offered };
    if (list.line === this.line) return { prints, line: list.line, offered };
    const wanted = list.keys.map((k) => k.key);
    // One that's missing is as good as one that can't be read: it's kept again once it's built.
    wanted.forEach((k) => this.handedIn.add(k));
    for await (const { key, bytes } of stepBytes(wanted)) {
      if (JSON.parse(await this.send<string>(isAnswers(key) ? 'answers-offer' : 'step-offer', { bytes }, [bytes.buffer])).ok) offered.push(key);
      else await dropSteps([key]);
    }
    return { prints, line: list.line, offered };
  }

  /** Keeps what slow steps built here for the next visit, once it has been quiet for a while. */
  private stepsSoon(ms = stepSettings.after) {
    clearTimeout(this.stepsTimer);
    if (!this.keepsSteps || stepsFailed || this.gone) return;
    this.stepsTimer = setTimeout(() => {
      if (this.busy || personBusy()) return this.stepsSoon(HANDS_OFF);
      // As with imports: nothing to show, and a crash is told and put right as any other is.
      this.keepSteps().catch((e) => { if (e instanceof EngineCrash && e.message !== 'Stopped') stepsFailed = true; });
    }, ms);
  }

  /** There's another amount of room for them, so more or fewer may fit. */
  keepStepsAgain() {
    this.keptSteps = this.keptAnswers = '';
    this.stepsSoon();
  }

  /** Keeps what slow steps built now, whatever the person does meanwhile: for an engine that's only there to do that. */
  async stepsNow() {
    if (!stepsFailed && !this.gone) await this.keepSteps(true).catch((e) => { if (e instanceof EngineCrash && e.message !== 'Stopped') stepsFailed = true; });
  }

  /** One step at a time, the slowest first. It ends as soon as anything else is wanted, and goes on when it's quiet again. */
  private async keepSteps(atOnce = false) {
    const { turn } = this, over = () => this.turn !== turn || this.gone || (!atOnce && personBusy()), build = buildName(this.native);
    const all = JSON.parse(await this.send<string>('step-sources', {}, [], true)) as { feature: number; key?: string; ms?: number; bytes?: number; from: string }[];
    const slow = all.flatMap((s) => (s.from !== 'no' && s.key && (s.ms ?? 0) >= stepSettings.least ? [{ ...s, key: s.key, ms: s.ms! }] : [])).sort((a, b) => b.ms - a.ms);
    if (!slow.length) return;
    const shown = JSON.parse(await this.send<string>('call', { message: JSON.stringify({ name: 'document_show', arguments: { omit_texts_over: BIG_TEXT } }) }, [], true));
    const is = shown.isError ? null : printsOf(shown.content[0].text);
    if (!is) return;
    if (over()) return this.stepsSoon(HANDS_OFF);
    const mark = `${is.id} ${slow.map((s) => s.key).join()}`;
    if (mark === this.keptSteps) return;
    const list = { id: `${build}/${is.id}`, line: (this.line ??= crypto.randomUUID()), build, prints: is.prints };
    const named = (l: typeof slow) => l.map(({ key, feature, ms }) => ({ key, feature, ms: Math.round(ms) }));
    // The list first: what no list names may be cleared out by another window.
    const answers = answersOf(build, list.line), known = await knownSteps([...slow.map((s) => s.key), answers]), kept: typeof slow = [];
    const withAnswers = known.has(answers) ? [{ key: answers, feature: 0, ms: 0 }] : [];
    if (!(await keepList({ ...list, keys: [...named(slow), ...withAnswers] }))) return void (stepsFailed = true);
    let size = 0;
    for (const s of slow) {
      const a = known.get(s.key), unread = s.from === 'built' && this.handedIn.has(s.key);
      // Named still, or it would be forgotten that it can't be.
      if (a?.bad) { kept.push(s); continue; }
      let bytes = a?.size;
      if (bytes === undefined || unread) {
        if (s.bytes && size + s.bytes > stepSettings.room) continue;
        if (over()) return this.stepsSoon(HANDS_OFF);
        const made = await this.send<{ info: string; bytes: Uint8Array<ArrayBuffer> }>('step-take', { feature: s.feature }, [], true).catch(async (e) => {
          if (e instanceof EngineCrash && e.message !== 'Stopped') await neverStep(s.key);
          throw e;
        });
        // The one it's asked for by its number may have changed meanwhile.
        if (this.turn !== turn || this.gone) return this.stepsSoon(HANDS_OFF);
        if (!JSON.parse(made.info).ok || size + made.bytes.length > stepSettings.room) continue;
        if (!(await keepStep(s.key, made.bytes))) return void (stepsFailed = true);
        this.handedIn.delete(s.key);
        bytes = made.bytes.length;
      }
      if (size + bytes > stepSettings.room) continue;
      size += bytes;
      kept.push(s);
    }
    if (over()) return this.stepsSoon(HANDS_OFF);
    const was = known.get(answers);
    const added = await this.send<number>('answers-added', {}, [], true), found = `${answers} ${added}`, room = Math.min(ANSWERS_ROOM, stepSettings.room - size);
    let there = !!was && (was.bad || (was.size > 0 && was.size <= room));
    if (added && room > 0 && !was?.bad && (!there || found !== this.keptAnswers)) {
      const made = await this.send<{ info: string; bytes: Uint8Array<ArrayBuffer> }>('answers-take', { feature: room }, [], true).catch(async (e) => {
        if (e instanceof EngineCrash && e.message !== 'Stopped') await neverStep(answers);
        throw e;
      });
      if (JSON.parse(made.info).ok && made.bytes.length && made.bytes.length <= room) {
        if (!(await keepStep(answers, made.bytes))) return void (stepsFailed = true);
        there = true;
        this.keptAnswers = found;
      }
    }
    await keepList({ ...list, keys: [...named(kept), ...(there ? [{ key: answers, feature: 0, ms: 0 }] : [])] });
    await tidySteps(BUILDS);
    this.keptSteps = mark;
  }

  /** Where each step's result came from, and how long it took. */
  async stepSources(): Promise<{ feature: number; key?: string; ms?: number; bytes?: number; from: 'built' | 'saved' | 'no'; why?: string }[]> {
    return JSON.parse(await this.send<string>('step-sources', {}, [], true));
  }

  /** How many megabytes it may take for what slow steps were before, for going back to that at once. */
  keepEarlier(megabytes: number) {
    this.earlier = megabytes;
    this.send('earlier-limit', { feature: megabytes }, [], true).catch(() => {});
  }

  /** Keeps the large imports built here for the next visit, once nothing else is going on. */
  private keepSoon() {
    clearTimeout(this.keepTimer);
    if (!this.toKeep || keepingFailed) return;
    this.keepTimer = setTimeout(() => {
      if (this.busy) return this.keepSoon();
      this.toKeep = false;
      // It's only a shortcut for later, so a failure is nothing to show. A crash is told and put right as any other is.
      this.keep().catch((e) => { if (e instanceof EngineCrash && e.message !== 'Stopped') keepingFailed = true; });
    }, KEEP_AFTER);
  }

  private async keep() {
    this.savedVersion ??= this.send<number>('saved-version');
    const version = await this.savedVersion;
    for (const s of JSON.parse(await this.send<string>('saved-sources')) as { feature: number; from: string }[]) {
      if (s.from !== 'built') continue;
      const { info, bytes } = await this.send<{ info: string; bytes: Uint8Array<ArrayBuffer> }>('saved-take', { feature: s.feature });
      const about = JSON.parse(info);
      if (!about.ok) continue;
      this.holds.add(about.text);
      await keepBuilt({ key: about.key, text: about.text, version }, bytes);
    }
  }

  /** Where each STEP import's parts came from: built from the file, or handed in as they were kept. */
  async importSources(): Promise<{ feature: number; from: 'built' | 'saved' | 'no'; why?: string }[]> {
    return JSON.parse(await this.send<string>('saved-sources'));
  }

  /** The last mesh sent, draft or not. The engine says when a mesh would be the same again, and it isn't sent. */
  private lastMesh = new Map<boolean, MeshData>();

  async mesh(upto: number | null, draft = false): Promise<MeshData> {
    const m = await this.send<any>('mesh', { upto: upto ?? -1, draft });
    // Now that it has its meshes too, which are kept along with it.
    if (upto === null && !draft) {
      this.keepSoon();
      this.stepsSoon();
    }
    const info = JSON.parse(m.info);
    if (info.same) {
      const kept = this.lastMesh.get(draft);
      if (kept) return kept;
      // Not kept here, which can't happen while it's the same engine: ask for it whole.
      this.resetMesh();
      return this.mesh(upto, draft);
    }
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    const p: Float32Array = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k];
        if (p[i + k] > max[k]) max[k] = p[i + k];
      }
    }
    const out: MeshData = { ...m, faces: info.faces ?? 0, edges: info.edges ?? 0, parts: (info.parts ?? []).map((p: { shape?: number }) => (p.shape === undefined ? p : { ...p, shape: `${this.id}.${p.shape}` })), min, max, error: info.ok ? undefined : info.error };
    if (info.ok) this.lastMesh.set(draft, out);
    else this.lastMesh.delete(draft);
    return out;
  }

  /** One of a mesh's bodies by its `shape`, at a level of fineness, or why there's none. It's of the app's own accord, so it doesn't show as being busy. `ms` is how long the kernel took for it. */
  async finer(shape: string, level: number): Promise<{ mesh: FineMesh; ms: number } | string> {
    const [id, number] = shape.split('.');
    if (id !== this.id) return 'gone';
    const m = await this.send<any>('mesh', { upto: Number(number), draft: level + 2 }, [], true);
    const said = JSON.parse(m.info);
    return said.ok ? { mesh: m, ms: Number(said.ms) } : String(said.error);
  }

  /** Makes the next mesh come whole. */
  private resetMesh() {
    this.lastMesh.clear();
    void this.send('mesh-reset');
  }

  async env(): Promise<Record<string, number>> {
    const v = JSON.parse(await this.send<string>('env'));
    // The kernel gives them in any order, and what's kept by them has to be found again.
    return v.error ? {} : Object.fromEntries(Object.entries<number>(v).sort(([x], [y]) => (x < y ? -1 : 1)));
  }

  async tools(): Promise<unknown[]> {
    return JSON.parse(await this.send<string>('tools')).result.tools;
  }

  /** An engineering drawing, laid out by the kernel. See `sx_drawing` in the engine for the arguments. */
  async drawing(args: object): Promise<DrawingResult> {
    return JSON.parse(await this.send<string>('drawing', { message: JSON.stringify(args) }));
  }

  /** An assembly's STEP or STL, which of its parts run into each other, or their exact volumes, or the open Part Studio's STEP. See `sx_assembly` in the engine. */
  async assembly(args: object, breakable = false): Promise<AssemblyResult> {
    const r = JSON.parse(await this.send<string>('assembly', { message: JSON.stringify(args) }, [], false, breakable));
    if (r.broken_off) throw new BrokenOff('It was broken off.');
    return r;
  }

  stl(): Promise<Uint8Array> {
    return this.send<Uint8Array>('stl');
  }

  /** Whether a call is running or waiting. */
  get busy() {
    return this.pending.size > this.aside.size;
  }

  /** Ends the instance for good, as an engine no tab needs any more. */
  dispose() {
    clearTimeout(this.keepTimer);
    clearTimeout(this.stepsTimer);
    this.gone = true;
    this.worker.terminate();
    this.unready(new EngineCrash('Stopped'));
    const stopped = [...this.pending.values()];
    this.pending.clear();
    this.breakable.clear();
    for (const p of stopped) p.reject(new EngineCrash('Stopped'));
  }

  /** Stops whatever is running by replacing the worker. The caller has to restore the document. */
  stop() {
    this.restart('Stopped');
  }

  private restart(why: string) {
    this.worker.terminate();
    const stopped = [...this.pending.values()];
    this.pending.clear();
    this.breakable.clear();
    this.onBusyChange?.(false);
    this.spawn();
    this.onCrash?.(why);
    for (const p of stopped) p.reject(new EngineCrash(why));
  }

  /** Says how many cores may be used now, for what's running already. */
  tellCores() {
    if (this.native) this.worker.postMessage({ op: 'cores', cores: coresToTell() });
  }
}

/** Imports this many bytes and more take gigabytes in an engine, and minutes to build in a fresh one. */
const BIG_OPEN = 20e6;

/**
 * The engine the open Part Studio works in. Each Part Studio keeps its own while it's among the last few open, so
 * going back to one finds it built, where opening it again would build it all, a large import included. Assemblies
 * and drawings share one of their own, so visiting them doesn't empty a Part Studio's.
 */
export let engine = new Engine();
// It counts for all native kernels, so telling one is enough. Each hears it with the next thing it's asked, too.
onCores(() => engine.tellCores());
onStepRoom(() => engine.keepStepsAgain());
let engineKey: string | null = null;
/** Engines by tab, the one used longest ago first, with what each one's document was as it was left. */
const pool = new Map<string, { engine: Engine; text: string | null }>();
const KEPT = 3;

type Events = { /** How far one set aside has got, whose tab was left as it was opened. */ aside?: (tab: string, p: Progress) => void; busy?: (b: boolean) => void; crash?: (message: string) => void; progress?: (p: Progress) => void };
let events: Events = {};

/** Only the engine in use speaks to the page. One set aside may still be opening what it was left with, and if it crashes, it's dropped. */
function hook(e: Engine) {
  e.onBusyChange = (b) => { if (e === engine) events.busy?.(b); };
  e.onProgress = (p) => {
    if (e === engine) return events.progress?.(p);
    for (const [k, v] of pool) if (v.engine === e) events.aside?.(k, p);
  };
  e.onCrash = (m) => {
    if (e === engine) return events.crash?.(m);
    for (const [k, v] of pool) if (v.engine === e) pool.delete(k);
    e.dispose();
  };
  e.onKind = () => { if (e === engine) setInWasm(!e.native); };
  e.keepsSteps = true;
}
hook(engine);
setInWasm(!engine.native);
engine.keepEarlier(EARLIER_HERE);

/** What the page does when the engine in use is busy, crashes or says how far it's got. */
export function listenToEngine(h: Events) {
  events = h;
}

/**
 * Makes a tab's engine the one in use, and says what document it holds: its text as it was left, or null when it's
 * new or its document isn't known. `leaving` is the document the engine in use holds now, to find it by later.
 */
export function useEngine(key: string, leaving: string | null): { text: string | null } {
  if (engineKey === key) return { text: leaving };
  if (engineKey !== null) pool.set(engineKey, { engine, text: leaving });
  const held = pool.get(key);
  pool.delete(key);
  if (held) engine = held.engine;
  else if (engineKey !== null) {
    engine = new Engine();
    hook(engine);
  }
  // The first engine, made before any tab was open, becomes the first tab's.
  engineKey = key;
  evict();
  for (const v of pool.values()) v.engine.keepEarlier(EARLIER_ASIDE);
  engine.keepEarlier(EARLIER_HERE);
  setInWasm(!engine.native);
  events.busy?.(engine.busy);
  return { text: held?.text ?? null };
}

/** Puts another engine, which has the same document open, in the place of the one in use. */
export function replaceEngine(by: Engine) {
  const was = engine;
  engine = by;
  hook(by);
  by.keepEarlier(EARLIER_HERE);
  setInWasm(!by.native);
  // Nobody hears of its end.
  was.onBusyChange = was.onProgress = was.onCrash = null;
  was.dispose();
}

/** Whether a native kernel can be had by now. If so, every engine from now on gets one. */
export function tryNative(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!portToTry) return resolve(false);
    const kernel = new NativeKernel(portToTry, ENGINE_BUILD, coresToTell());
    kernel.onmessage = ({ data }) => {
      const there = 'ready' in data;
      kernel.terminate();
      if (there) nativeIsBack();
      else if ('unavailable' in data) giveUpNative(data.unavailable, !!data.slow);
      resolve(there);
    };
  });
}

/**
 * Part Studios beyond the last few give their engines up, the one used longest ago first, and of those with a large
 * import, which take gigabytes, only one is kept aside.
 */
function evict() {
  let studios = [...pool.keys()].filter((k) => k !== '').length;
  let heavy = [...pool.values()].filter((v) => heavyText(v.text)).length;
  for (const [k, v] of [...pool]) {
    if (k === '') continue;
    if (studios <= KEPT - 1 && heavy <= 1) break;
    if (studios <= KEPT - 1 && !heavyText(v.text)) continue;
    v.engine.dispose();
    pool.delete(k);
    studios--;
    if (heavyText(v.text)) heavy--;
  }
}

/** The largest text a document names by its hash, in bytes. */
function largestText(text: string) {
  let most = 0;
  for (const m of text.matchAll(/"bytes"\s*:\s*(\d+)/g)) most = Math.max(most, Number(m[1]));
  return most;
}

/** Whether a document names imports big enough that its engine holds gigabytes. */
export function heavyText(text: string | null) {
  let bytes = 0;
  for (const m of (text ?? '').matchAll(/"bytes"\s*:\s*(\d+)/g)) bytes += Number(m[1]);
  return bytes > BIG_OPEN;
}

/** The engine kept for a tab that isn't open, and the document it holds. */
export const heldEngine = (tab: string) => pool.get(tab);

/** The tab whose engine is in use. */
export const engineTab = () => engineKey;

/** Forgets a tab's engine, as when the tab is deleted. */
export function dropEngine(key: string) {
  pool.get(key)?.engine.dispose();
  pool.delete(key);
}
