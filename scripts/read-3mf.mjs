// Reads a 3MF back for the tests, by another program's zip and XML, so a mistake of the app's isn't made twice.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Its unit, its objects with name, color, volume and whether they're closed, and its items with the box each takes up. */
export function read3mf(bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'schmishape-3mf-')), path = join(dir, 'x.3mf');
  writeFileSync(path, bytes);
  const read = spawnSync('python3', ['-I', '-c', `
import sys, json, zipfile, xml.etree.ElementTree as E
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
n = '{http://schemas.microsoft.com/3dmanufacturing/core/2015/02}'
E.fromstring(z.read('[Content_Types].xml')); target = E.fromstring(z.read('_rels/.rels'))[0].get('Target')
m = E.fromstring(z.read(target[1:])); objs = {}; colors = [b.get('displaycolor') for b in m.iter(n + 'base')]
for o in m.iter(n + 'object'):
  v = [[float(p.get(k)) for k in 'xyz'] for p in o.iter(n + 'vertex')]; t = [[int(p.get(k)) for k in ('v1', 'v2', 'v3')] for p in o.iter(n + 'triangle')]
  edges = {}
  for a in t:
    for i in range(3): edges[(a[i], a[(i + 1) % 3])] = edges.get((a[i], a[(i + 1) % 3]), 0) + 1
  vol = sum(sum(v[a][i] * (v[b][(i + 1) % 3] * v[c][(i + 2) % 3] - v[b][(i + 2) % 3] * v[c][(i + 1) % 3]) for i in range(3)) for a, b, c in t) / 6
  objs[o.get('id')] = dict(name=o.get('name'), color=colors[int(o.get('pindex'))] if o.get('pindex') else None, v=v, volume=vol, closed=all(c == 1 and edges.get((b, a)) == 1 for (a, b), c in edges.items()))
items = []
for i in m.iter(n + 'item'):
  o = objs[i.get('objectid')]; f = [float(x) for x in i.get('transform', '1 0 0 0 1 0 0 0 1 0 0 0').split()]
  p = [[sum(q[r] * f[r * 3 + k] for r in range(3)) + f[9 + k] for k in range(3)] for q in o['v']]
  items.append(dict(name=o['name'], lo=[min(q[k] for q in p) for k in range(3)], hi=[max(q[k] for q in p) for k in range(3)]))
print(json.dumps(dict(unit=m.get('unit'), objects=[{k: x for k, x in o.items() if k != 'v'} for o in objs.values()], items=items)))
`, path], { encoding: 'utf8' });
  rmSync(dir, { recursive: true });
  return read.status === 0 ? { read: JSON.parse(read.stdout) } : { read: null, why: read.stderr };
}
