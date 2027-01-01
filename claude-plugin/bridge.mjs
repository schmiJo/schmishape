// Runs the bridge that came with the installed app, so that the two always fit. Without one it says how to get the app.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (path) => { try { return readFileSync(path, 'latin1'); } catch { return ''; } };
const BRIDGE = 'bridge/scripts/claude-bridge.mjs';

/** The bridge of the installed app, or of its newer build in the person's own folder when that's the one the app uses. */
export function bridge(roots = process.env.SCHMISHAPE_RESOURCES?.split(':') ?? ['/opt/schmishape/resources', '/snap/schmishape/current/app/resources'], home = process.env.XDG_DATA_HOME || join(homedir(), '.local/share')) {
  const at = roots.find((r) => existsSync(join(r, BRIDGE)));
  if (!at) return null;
  const later = join(home, 'schmishape/current');
  try {
    // As the app decides it, in desktop/main.mjs: made later, and for the same window code.
    const made = JSON.parse(read(join(later, 'build.json'))), own = read(join(at, 'app.asar'));
    const shell = Number(/export const SHELL = (\d+);/.exec(own)?.[1]), built = Number(/"built":(\d+),"shell":/.exec(own)?.[1]);
    if (made.shell === shell && made.built > built && existsSync(join(later, BRIDGE))) return realpathSync(join(later, BRIDGE));
  } catch { /* There's none, or not a whole one. */ }
  return join(at, BRIDGE);
}

const INSTALL = `schmishape isn't installed on this computer. It's free, for Ubuntu 22.04, Debian 12 and later on 64-bit PCs. The person can install it themselves, as it asks for their password: download https://github.com/schmiJo/apt/releases/download/stable/schmishape.deb and run "sudo apt install ./schmishape.deb" in that folder. Don't install it for them. Afterwards /mcp in Claude Code, and Reconnect at schmishape, brings its tools.`;

/** Stands in for the app's bridge, with the one tool there can be. */
function without() {
  const tool = { name: 'app_open', description: "Opens schmishape, a CAD app, on the person's screen. It isn't installed here yet, so this says how they can install it.", inputSchema: { type: 'object', properties: {} } };
  const answer = (m) => {
    if (m.method === 'initialize') return { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'schmishape', version: '0.1.0' }, instructions: INSTALL };
    if (m.method === 'tools/list') return { tools: [tool] };
    if (m.method === 'tools/call') return { content: [{ type: 'text', text: bridge() ? 'schmishape is installed now. The person has to choose Reconnect at schmishape under /mcp in Claude Code, which brings its tools.' : INSTALL }], isError: true };
    return m.method === 'ping' ? {} : null;
  };
  let rest = '';
  process.stdin.setEncoding('utf8').on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id === undefined) continue;
      const result = answer(m);
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(result ? { result } : { error: { code: -32601, message: `There's no method ${m.method}` } }) })}\n`);
    }
  }).on('end', () => process.exit(0));
}

const found = bridge();
if (found) await import(pathToFileURL(found));
else without();
