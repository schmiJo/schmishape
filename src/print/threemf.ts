/**
 * A 3MF file, which slicers read with each part's name, color and unit, where an STL is only triangles. Pure, so a test can
 * read it back without the app.
 */
import { zip } from '../assembly/urdf';
import type { V3 } from '../viewport/math';
import { bedAxes } from './lay';
import type { Solid } from './solid';

/** Where a part's own origin and axes go. */
export interface Place { x: V3; y: V3; z: V3; origin: V3 }
export interface MfPart { name: string; /** Like #4f7cac. */ color?: string; solid: Solid; /** Once where it is, if left out. */ at?: Place[] }

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (v: number) => String(Number(v.toFixed(5)) || 0);

/** Turns a part so that `up` is up, and sets it down on the bed, where it was across it. */
export function turnedUp(s: Solid, up: V3): Place {
  const [x, y] = bedAxes(up), row = (k: number): V3 => [x[k], y[k], up[k]];
  let low = Infinity;
  for (let i = 0; i < s.places.length; i += 3) low = Math.min(low, up[0] * s.places[i] + up[1] * s.places[i + 1] + up[2] * s.places[i + 2]);
  return { x: row(0), y: row(1), z: row(2), origin: [0, 0, -low] };
}

function model(parts: MfPart[]): string {
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<metadata name="Application">schmishape</metadata>\n<resources>\n'];
  const colors = [...new Set(parts.flatMap((p) => (p.color ? [p.color.toUpperCase()] : [])))];
  if (colors.length) out.push(`<basematerials id="1">${colors.map((c) => `<base name="${c}" displaycolor="${c}"/>`).join('')}</basematerials>\n`);
  parts.forEach(({ name, color, solid: s }, i) => {
    out.push(`<object id="${i + 2}" type="model" name="${xml(name)}"${color ? ` pid="1" pindex="${colors.indexOf(color.toUpperCase())}"` : ''}><mesh><vertices>\n`);
    // Only the corners in use, numbered as they come.
    const number = new Int32Array(s.places.length / 3).fill(-1), lines: string[] = [];
    let n = 0;
    for (const c of s.corners) if (number[c] < 0) { number[c] = n++; lines.push(`<vertex x="${num(s.places[c * 3])}" y="${num(s.places[c * 3 + 1])}" z="${num(s.places[c * 3 + 2])}"/>`); }
    out.push(lines.join('\n'), '\n</vertices><triangles>\n');
    const tris: string[] = [];
    for (let t = 0; t < s.count; t++) tris.push(`<triangle v1="${number[s.corners[t * 3]]}" v2="${number[s.corners[t * 3 + 1]]}" v3="${number[s.corners[t * 3 + 2]]}"/>`);
    out.push(tris.join('\n'), '\n</triangles></mesh></object>\n');
  });
  out.push('</resources>\n<build>\n');
  parts.forEach(({ at }, i) => {
    if (!at) out.push(`<item objectid="${i + 2}"/>\n`);
    else for (const p of at) out.push(`<item objectid="${i + 2}" transform="${[...p.x, ...p.y, ...p.z].map((v) => String(Number(v.toFixed(9)) || 0)).join(' ')} ${p.origin.map(num).join(' ')}"/>\n`);
  });
  out.push('</build>\n</model>\n');
  return out.join('');
}

export async function threeMf(parts: MfPart[]): Promise<Uint8Array> {
  const file = async (name: string, text: string) => {
    const data = new TextEncoder().encode(text);
    const packed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    return { name, data, packed };
  };
  return zip([
    await file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    await file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    await file('3D/3dmodel.model', model(parts)),
  ]);
}
