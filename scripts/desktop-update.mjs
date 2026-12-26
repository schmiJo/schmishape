// Updates the installed desktop app without a password: puts the build in dist/ in ~/.local/share/schmishape, where the
// app looks for one newer than its own at each start. Usage: node scripts/desktop-update.mjs, after a build.
// With --stamp it only writes what a package needs: desktop/build.json, which says when it was made, and the list of the
// kernel's tools, which goes beside the bridge so that it needn't have an engine of its own.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { SHELL } from '../desktop/shell.mjs';
import { kernelToolList } from './kernel-tools.mjs';

const root = resolve(import.meta.dirname, '..');
const build = { built: Date.now(), shell: SHELL };
const list = JSON.stringify(await kernelToolList());
if (process.argv.includes('--stamp')) {
  writeFileSync(join(root, 'desktop/build.json'), JSON.stringify(build));
  writeFileSync(join(root, 'desktop/kernel-tools.json'), list);
  process.exit();
}
if (!existsSync(join(root, 'dist/index.html'))) { console.error('There’s no build in dist/. Run pnpm desktop:update, which makes one.'); process.exit(1); }

writeFileSync(join(root, 'desktop/kernel-tools.json'), list);

const home = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'schmishape');
const builds = join(home, 'builds');
const name = String(build.built);
const to = join(builds, name);
mkdirSync(to, { recursive: true });
cpSync(join(root, 'dist'), join(to, 'dist'), { recursive: true });
// What the package has beside it for Claude Code, as package.json lists it.
for (const { from, to: at } of JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build.extraResources) cpSync(join(root, from), join(to, at));
writeFileSync(join(to, 'build.json'), JSON.stringify(build));

// Put in place in one step, so a start meanwhile finds the old one or the new one whole.
const link = join(home, `current.${process.pid}`);
symlinkSync(join('builds', name), link);
renameSync(link, join(home, 'current'));
// An app that's open still loads from the build it started with, so the last few stay.
for (const old of readdirSync(builds).filter((n) => /^\d+$/.test(n)).sort().slice(0, -3)) rmSync(join(builds, old), { recursive: true, force: true });

const installed = '/opt/schmishape/resources/app.asar';
if (existsSync(installed)) {
  // A package from before there were updates, or for other window code, wouldn't look here.
  const said = readFileSync(installed).toString('latin1');
  const has = /export const SHELL = (\d+);/.exec(said)?.[1];
  if (Number(has) !== SHELL) {
    console.log('The installed app can’t take this update: its window code has changed too. Run pnpm desktop:deb and install the package.');
    process.exit(2);
  }
}
console.log('Updated. schmishape shows it the next time it starts.');
