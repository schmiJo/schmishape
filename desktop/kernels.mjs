// Runs the native kernels, in a process of its own so that a large model passing through holds up no window. Each engine
// of a page has a port to here, and gets a program of its own at the other end: engine/native/main.rs, which says what
// goes in and comes out. A program ends with its port, and all of them end with this process, as their input does.
//
// A page can only say what's in OPS. Which program that is, and where, comes from main.mjs.
import { spawn } from 'node:child_process';
import { closeSync, ftruncateSync, openSync, readSync, unlinkSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const OPS = { call: 1, mesh: 2, 'mesh-reset': 3, drawing: 4, assembly: 5, env: 6, tools: 7, 'saved-version': 8, 'saved-sources': 9, 'saved-take': 10, 'saved-offer': 11, stl: 12 };
const HELLO = 1, ANSWER = 2, PROGRESS = 3, CRASH = 4, FILED = 5;
/** Said beside the requests: a large answer has been taken out of the file. Any other number is how many threads to use. */
const TAKEN = 0;
/** How long a program that's running may take to say hello, on a very busy computer. One that has ended isn't waited for. */
const PATIENT = 60_000;
/** Said in place of a build by one that's running, but hasn't got round to saying it. */
const SLOW = Symbol('slow');
/** More than any page has at once. */
const MOST = 40;
const CORES = availableParallelism();

/** How many cores all kernels together may use, as the settings say. Nobody having said, half, so that the rest stays free. */
let cores = null;
const all = new Set();
/** Shares the cores out among the kernels at work, so that several at once don't take more than one alone. */
function share() {
  const busy = [...all].filter((k) => k.waiting.length), have = cores ?? Math.max(1, CORES >> 1);
  busy.forEach((k, i) => k.use(Math.max(1, Math.floor(have / busy.length) + (i < have % busy.length ? 1 : 0))));
}

/** A nameless file in memory that a program puts its large answers in, or null where there can't be one. */
let files = 0;
function memory() {
  // A snap may only make those that begin with its name.
  const path = `/dev/shm/${process.env.SNAP_NAME ? `snap.${process.env.SNAP_NAME}.` : ''}schmishape-${process.pid}-${files++}`;
  try {
    const file = openSync(path, 'wx+', 0o600);
    unlinkSync(path);
    return file;
  } catch {
    return null;
  }
}

/** The program that said it's the page's own, by the page's build. */
const known = new Map();

class Kernel {
  /** Requests that have no answer yet, the one being worked on first. */
  waiting = [];
  child = null;
  threads = 0;
  gone = false;
  /** None was to be had only because the computer is busy. */
  slow = false;

  constructor(port, { programs, owner }) {
    this.port = port;
    this.programs = programs;
    this.owner = owner;
    all.add(this);
    port.on('message', ({ data }) => this.hear(data));
    port.on('close', () => this.end());
    port.start();
  }

  async hear(m) {
    if (!m || typeof m !== 'object') return;
    if (m.cores !== undefined) {
      const n = Number.isInteger(m.cores) && m.cores >= 1 ? Math.min(m.cores, CORES) : null;
      if (n !== cores) { cores = n; share(); }
    }
    if (typeof m.build === 'string') {
      if (this.build !== undefined) return;
      this.build = m.build;
      const why = await this.start();
      if (this.gone) return;
      this.port.postMessage(why ? { unavailable: why, slow: this.slow } : { ready: true });
      if (why) this.end();
      return;
    }
    const op = Object.hasOwn(OPS, m.op) ? OPS[m.op] : null;
    if (op === null || !this.build) return;
    const whole = (n) => (Number.isInteger(n) ? n : 0);
    const bytes = typeof m.message === 'string' ? Buffer.from(m.message) : m.bytes instanceof Uint8Array ? m.bytes : null;
    this.waiting.push({ id: m.id, op, a: whole(m.a), b: whole(m.b), bytes });
    if (this.waiting.length === 1) share();
    this.send(this.waiting.at(-1));
  }

  /** Starts the program made along with the page's engine. Gives why there's none, or nothing once it's there. */
  async start() {
    if ([...all].filter((k) => k.owner === this.owner).length > MOST) return 'there are too many already';
    const first = known.get(this.build);
    let why = 'it isn’t in this package';
    this.slow = false;
    for (const path of first ? [first] : this.programs) {
      const said = await this.launch(path);
      if (this.gone) return 'it was ended';
      if (said === this.build) { known.set(this.build, path); this.child.ready = true; return null; }
      // The page tries again later, as there's nothing wrong with it.
      if (said === SLOW) this.slow = true;
      why = this.slow ? 'the computer was too busy to start it' : said === null ? 'it doesn’t start on this computer' : 'it’s from another version than the app';
      this.drop();
    }
    return why;
  }

  /** Starts a program, and gives which build it says it is, null if it doesn't start, or SLOW if it's still at it. */
  launch(path) {
    return new Promise((done) => {
      const file = memory();
      const child = (this.child = spawn(path, [], { stdio: ['pipe', 'pipe', 'pipe', 'pipe', file ?? 'ignore'], env: {}, cwd: '/' }));
      this.threads = 0;
      const late = setTimeout(() => done(child.pid !== undefined && child.exitCode === null && child.signalCode === null ? SLOW : null), PATIENT);
      child.said = '';
      child.stderr.setEncoding('utf8').on('data', (d) => { child.said = (child.said + d).slice(-2000); });
      child.stdin.on('error', () => {});
      child.stdio[3].on('error', () => {});
      child.on('error', () => done(null));
      child.stdout.on('data', reader((kind, n, bytes) => {
        if (this.child !== child) return;
        if (kind === FILED) {
          for (let at = 0, n; at < bytes.length; at += n) if (!(n = readSync(file, bytes, at, bytes.length - at, at))) return void child.kill('SIGKILL');
          ftruncateSync(file);
          this.aside(TAKEN);
          kind = ANSWER;
        }
        if (kind === HELLO) { clearTimeout(late); done(Buffer.from(bytes).toString()); }
        else this.said(kind, n, bytes);
      }));
      // After its last words have been read.
      child.on('close', (code, signal) => {
        clearTimeout(late);
        done(null);
        if (file !== null) closeSync(file);
        if (this.child === child && child.ready) this.ended(lastWords(child.said, signal ?? code));
      });
    });
  }

  said(kind, n, bytes) {
    if (kind === PROGRESS) this.port.postMessage({ progress: Buffer.from(bytes).toString() });
    else if (kind === CRASH) this.crash = Buffer.from(bytes).toString();
    else if (kind === ANSWER) {
      const r = this.waiting.shift();
      if (!r) return;
      this.port.postMessage({ id: r.id, n, bytes: r.op === OPS.mesh ? pieces(bytes) : bytes });
      if (!this.waiting.length) share();
    }
  }

  /** The program is gone, with its document. As in a browser, what it was at fails, and the rest go to a new one. */
  async ended(words) {
    const crash = this.crash ?? words, failed = this.waiting.shift();
    this.crash = undefined;
    this.child = null;
    // With nothing to do, or no other to be had, the page starts over.
    if (!failed) return this.lose(crash);
    this.port.postMessage({ id: failed.id, crash });
    const why = await this.start();
    if (this.gone) return;
    if (why) return this.lose(crash);
    share();
    for (const r of this.waiting) this.send(r);
  }

  send(r) {
    // Those that wait while a new one starts are sent once it has.
    if (!this.child || !this.child.ready) return;
    this.write(r.op, r.a, r.b, r.bytes);
  }

  use(threads) {
    if (threads === this.threads || !this.child?.ready) return;
    this.threads = threads;
    this.aside(threads);
  }

  aside(n) {
    const word = Buffer.alloc(4);
    word.writeUInt32LE(n);
    this.child.stdio[3].write(word);
  }

  write(op, a, b, bytes) {
    const head = Buffer.alloc(24);
    head.writeUInt32LE(op, 0);
    head.writeInt32LE(a, 4);
    head.writeInt32LE(b, 8);
    head.writeBigUInt64LE(BigInt(bytes?.length ?? 0), 16);
    const { stdin } = this.child;
    stdin.cork();
    stdin.write(head);
    if (bytes?.length) stdin.write(bytes);
    stdin.uncork();
  }

  drop() {
    const { child } = this;
    this.child = null;
    child?.kill('SIGKILL');
  }

  lose(why) {
    this.port.postMessage({ lost: why });
    this.end();
  }

  end() {
    if (this.gone) return;
    this.gone = true;
    all.delete(this);
    this.drop();
    this.waiting = [];
    this.port.close();
    share();
  }
}

/** A mesh comes as seven lengths of eight bytes each and then what's that long. Each goes on by itself, so that the page needn't take it apart. */
function pieces(bytes) {
  const lengths = new DataView(bytes.buffer, 0, 56);
  let at = 56;
  return Array.from({ length: 7 }, (_, i) => bytes.slice(at, (at += Number(lengths.getBigUint64(i * 8, true)))));
}

/** What to say of one that ended without a word of its own. */
function lastWords(said, how) {
  if (/memory allocation of/.test(said)) return 'The kernel ran out of memory.';
  if (/overflowed its stack/.test(said)) return 'The kernel went too deep and ran out of stack.';
  return `The kernel ended by itself (${how}).`;
}

/** Puts together what comes in pieces: calls back with each message's kind, number and bytes, which are its own. */
function reader(tell) {
  const head = Buffer.alloc(16);
  let filled = 0, body = null, at = 0;
  return (chunk) => {
    for (let i = 0; i < chunk.length;) {
      if (!body) {
        const n = chunk.copy(head, filled, i, i + 16 - filled);
        i += n;
        filled += n;
        if (filled < 16) return;
        // In memory of its own, as passing on part of a larger piece passes on all of it.
        body = new Uint8Array(new ArrayBuffer(Number(head.readBigUInt64LE(8))));
        // What's in the file isn't in here.
        at = head.readUInt32LE(0) === FILED ? body.length : 0;
      }
      const n = chunk.copy(body, at, i, i + body.length - at);
      i += n;
      at += n;
      if (at < body.length) return;
      const whole = body;
      body = null;
      filled = 0;
      tell(head.readUInt32LE(0), head.readUInt32LE(4), whole);
    }
  };
}

process.parentPort.on('message', ({ data, ports: [port] }) => { if (port) new Kernel(port, data); });
