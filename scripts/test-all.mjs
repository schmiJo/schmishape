// Runs every suite against one frozen build of the app, so the code can be changed while they run.
// Usage: node scripts/test-all.mjs [--short] [--jobs 3] [--out <folder>] [--no-build] [suite …]
// With --short it's the few in SHORT, and any that are named as well: those for what was changed.
// A suite is named by its file without `smoke-` or `test-`, such as `features` or `assembly`.
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, otherwise) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? otherwise : args.splice(at, 2)[1];
};
const flag = (name) => {
  const at = args.indexOf(`--${name}`);
  if (at >= 0) args.splice(at, 1);
  return at >= 0;
};
const jobs = Number(option('jobs', Math.max(1, Math.min(3, Math.floor(cpus().length / 6)))));
const out = resolve(option('out', mkdtempSync(join(tmpdir(), 'schmishape-test-'))));
const noBuild = flag('no-build');
/** What an update always has to pass: nothing lost, undone wrongly or built twice, one of each kind of document made from start to end, and all that takes only seconds. */
const SHORT = ['opening', 'preview-placed', 'preview-cores', 'upto', 'tabs', 'versions', 'merge', 'merge-claude', 'perf', 'claude', 'assembly', 'sketch-tools', 'scope', 'started-from', 'joining', 'gear', 'checks', 'kernel', 'standard-parts', 'mechanism', 'gap', 'assembly-solver', 'torques', 'search', 'drive', 'sub', 'range-search', 'placing', 'stl', 'stl-solids', 'spline-drag', 'through-points', 'closed-splines', 'ellipse', 'curve-edits', 'notes', 'text-tools', 'standard-placing', 'standard-rings', 'picture', 'lamp-sketch', 'lamp3-sketch', 'lamp-assembly', 'lamp2-assembly', 'lamp3-assembly', 'lamp-parts', 'lamp2-parts', 'lamp3-parts', 'boxes', 'preview-first'];
if (flag('short')) args.push(...SHORT);
mkdirSync(out, { recursive: true });

// Longest first, so the last one running isn't the longest.
const size = (f) => statSync(join(root, 'scripts', f)).size;
const suites = readdirSync(join(root, 'scripts'))
  .filter((f) => /^(smoke(-.*)?|test-(?!all).*)\.mjs$/.test(f))
  .map((f) => ({ file: f, name: f === 'smoke.mjs' ? 'smoke' : f.replace(/^(smoke|test)-|\.mjs$/g, '') }))
  .filter((s) => !args.length || args.includes(s.name))
  .sort((a, b) => size(b.file) - size(a.file));
if (!suites.length) { console.error(`No suite called ${args.join(', ')}`); process.exit(1); }

const site = join(out, 'site');
if (!noBuild || !existsSync(site)) {
  for (const command of [['tsc', '--noEmit'], ['vite', 'build', '--outDir', site, '--emptyOutDir', '--logLevel', 'warn']]) {
    const ran = spawnSync(join(root, 'node_modules/.bin', command[0]), command.slice(1), { cwd: root, stdio: 'inherit' });
    if (ran.status !== 0) { console.error(`${command[0]} failed`); process.exit(1); }
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(join(site, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  const file = path.endsWith(sep) ? join(path, 'index.html') : path;
  if (!file.startsWith(site) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/`;
console.log(`${suites.length} suites, ${jobs} at a time, on ${url}\nlogs and screenshots in ${out}`);

const failed = [];
const queue = [...suites];
const started = Date.now();
async function worker() {
  for (let s = queue.shift(); s; s = queue.shift()) {
    const log = join(out, `${s.name}.log`);
    const at = Date.now();
    const code = await new Promise((done) => {
      const to = createWriteStream(log);
      const child = spawn(process.execPath, [join(root, 'scripts', s.file), url, join(out, s.name)], { cwd: root });
      const late = setTimeout(() => child.kill(), 20 * 60_000);
      child.stdout.pipe(to, { end: false });
      child.stderr.pipe(to, { end: false });
      child.on('close', (c) => { clearTimeout(late); to.end(() => done(c ?? 1)); });
    });
    const text = spawnSync('cat', [log], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
    const ok = (text.match(/^ {2}ok /gm) ?? []).length;
    const bad = text.split('\n').filter((l) => /^ {2}FAIL |problem:/.test(l));
    console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${s.name.padEnd(17)} ${String(ok).padStart(4)} passed, ${Math.round((Date.now() - at) / 1000)} s`);
    if (code !== 0) {
      failed.push(s.name);
      for (const l of bad.length ? bad.slice(0, 12) : text.trim().split('\n').slice(-8)) console.log(`       ${l.trim().slice(0, 400)}`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, suites.length) }, worker));
server.close();
console.log(`${failed.length ? `failed: ${failed.join(', ')}` : 'all passed'} in ${Math.round((Date.now() - started) / 1000)} s`);
if (!failed.length) rmSync(site, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
