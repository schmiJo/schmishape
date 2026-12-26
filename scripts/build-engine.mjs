// Builds the Rust engine to WebAssembly and puts it where the worker imports it from.
//
// The kernel comes from ../core_shape as it is checked out, unless engine/kernel-rev names a commit of it: then that
// commit is exported with `git archive` into engine/.kernel/<rev>, which only reads the kernel's repository, and the
// engine is built against that copy. That's for using kernel work that isn't on its master yet. Delete the file to go
// back to the checkout.
//
// With --native it also builds the desktop app's kernel from the same code, as desktop/kernel/schmishape-kernel. It has the
// SHA-256 of engine.wasm in it, so the app can tell that the two belong together.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, PATH: `${join(homedir(), '.cargo/bin')}:${process.env.PATH}` };
const kernelRepo = resolve(root, '../core_shape');
const revFile = join(root, 'engine/kernel-rev');
const rev = process.env.KERNEL_REV ?? (existsSync(revFile) ? readFileSync(revFile, 'utf8').trim() : '');

const native = process.argv.includes('--native');
let manifest = 'engine/Cargo.toml', nativeManifest = 'engine/native/Cargo.toml';
if (rev) {
  const full = spawnSync('git', ['-C', kernelRepo, 'rev-parse', '--verify', `${rev}^{commit}`], { encoding: 'utf8' });
  if (full.status !== 0) {
    console.error(`engine/kernel-rev names ${rev}, which isn't a commit of ${kernelRepo}`);
    process.exit(1);
  }
  const hash = full.stdout.trim();
  const copy = join(root, 'engine/.kernel', hash.slice(0, 12));
  if (!existsSync(join(copy, 'Cargo.toml'))) {
    rmSync(copy, { recursive: true, force: true });
    mkdirSync(copy, { recursive: true });
    const tar = spawnSync('sh', ['-c', `git -C "${kernelRepo}" archive "${hash}" | tar -x -C "${copy}"`], { stdio: 'inherit' });
    if (tar.status !== 0) process.exit(tar.status ?? 1);
  }
  // The same manifest, pointed at the copy, beside it so the engine's own one is left as it is.
  const own = readFileSync(join(root, 'engine/Cargo.toml'), 'utf8');
  const pointed = own
    .replaceAll('../../core_shape/', `${copy}/`)
    .replace('[lib]', `[lib]\npath = "${join(root, 'engine/src/lib.rs')}"`);
  const dir = join(root, 'engine/.kernel/manifest');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Cargo.toml'), pointed);
  if (existsSync(join(root, 'engine/Cargo.lock')) && !existsSync(join(dir, 'Cargo.lock'))) copyFileSync(join(root, 'engine/Cargo.lock'), join(dir, 'Cargo.lock'));
  manifest = join(dir, 'Cargo.toml');
  // And the desktop app's.
  const nativeDir = join(root, 'engine/.kernel/native');
  mkdirSync(nativeDir, { recursive: true });
  writeFileSync(join(nativeDir, 'Cargo.toml'), readFileSync(join(root, 'engine/native/Cargo.toml'), 'utf8')
    .replaceAll('../../../core_shape/', `${copy}/`)
    .replace('path = "main.rs"', `path = "${join(root, 'engine/native/main.rs')}"`));
  copyFileSync(join(root, 'engine/native/Cargo.lock'), join(nativeDir, 'Cargo.lock'));
  nativeManifest = join(nativeDir, 'Cargo.toml');
  console.log(`kernel ${rev} (${hash.slice(0, 7)}), not the checkout`);
}

const built = spawnSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '--manifest-path', manifest, '--target-dir', join(root, 'engine/target')], { cwd: root, env, stdio: 'inherit' });
if (built.status !== 0) process.exit(built.status ?? 1);
const from = join(root, 'engine/target/wasm32-unknown-unknown/release/schmishape_engine.wasm');
const to = join(root, 'src/engine/engine.wasm');
copyFileSync(from, to);
console.log(`engine.wasm ${(statSync(to).size / 1024).toFixed(0)} KiB`);

if (native) {
  const pair = createHash('sha256').update(readFileSync(to)).digest('hex');
  const target = 'x86_64-unknown-linux-gnu';
  const ran = spawnSync('cargo', ['build', '--release', '--target', target, '--manifest-path', nativeManifest, '--target-dir', join(root, 'engine/target')], { cwd: root, env: { ...env, SCHMISHAPE_ENGINE: pair }, stdio: 'inherit' });
  if (ran.status !== 0) process.exit(ran.status ?? 1);
  mkdirSync(join(root, 'desktop/kernel'), { recursive: true });
  const program = join(root, 'desktop/kernel/schmishape-kernel');
  // One that's running can't be written over, only replaced.
  rmSync(program, { force: true });
  copyFileSync(join(root, 'engine/target', target, 'release/schmishape-kernel'), program);
  chmodSync(program, 0o755);
  console.log(`schmishape-kernel ${(statSync(program).size / 1024).toFixed(0)} KiB`);
}
