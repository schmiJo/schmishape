/** Flat faces written as a STEP file, which is what the kernel reads solids and surfaces from. */
import type { Face } from './flat';

export interface Solid { name: string; shells: Face[][]; open: boolean }

export function stepOf(v: Float64Array, solids: Solid[]): string {
  const out: string[] = [];
  let line = 0, held: string[] = [];
  const add = (body: string) => {
    held.push(`#${++line}=${body};`);
    if (held.length === 4096) { out.push(held.join('\n')); held = []; }
    return line;
  };
  const real = (x: number, digits: number) => {
    const s = String(Number(x.toPrecision(digits)) || 0);
    const e = s.indexOf('e');
    return e < 0 ? (s.includes('.') ? s : `${s}.`) : `${s.slice(0, e).includes('.') ? s.slice(0, e) : `${s.slice(0, e)}.`}E${s.slice(e + 1)}`;
  };
  const three = (a: ArrayLike<number>, digits: number, from = 0) => `(${real(a[from], digits)},${real(a[from + 1], digits)},${real(a[from + 2], digits)})`;
  const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]+/g, (x) => `\\X2\\${[...Array(x.length).keys()].map((i) => x.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('')}\\X0\\`);
  const where = add("APPLICATION_CONTEXT('')"), product = add(`PRODUCT_CONTEXT('',#${where},'mechanical')`), part = add(`PRODUCT('${text(solids[0].name)}','','',(#${product}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',#${part})`), stage = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${where},'design')`), definition = add(`PRODUCT_DEFINITION('','',#${formation},#${stage})`), shape = add(`PRODUCT_DEFINITION_SHAPE('','',#${definition})`);
  const mm = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))'), rad = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))'), sr = add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const off = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-6),#${mm},'distance_accuracy_value','')`);
  const context = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${off}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${mm},#${rad},#${sr}))REPRESENTATION_CONTEXT('',''))`);

  const point = new Map<number, number>(), vertex = new Map<number, number>();
  const pointOf = (i: number) => { let k = point.get(i); if (!k) point.set(i, (k = add(`CARTESIAN_POINT('',${three(v, 12, 3 * i)})`))); return k; };
  const vertexOf = (i: number) => { let k = vertex.get(i); if (!k) vertex.set(i, (k = add(`VERTEX_POINT('',#${pointOf(i)})`))); return k; };
  const items: number[] = [];
  for (const { name, shells, open } of solids) {
    const made = shells.map((faces) => {
      const edges = new Map<number, { id: number; from: number }>(), n = v.length / 3;
      const list = faces.map((f) => {
        const bounds = f.loops.map((loop, i) => {
          const sides = loop.map((a, k) => {
            const b = loop[(k + 1) % loop.length], key = a < b ? a * n + b : b * n + a;
            let e = edges.get(key);
            if (!e) {
              const d = [0, 1, 2].map((x) => v[3 * b + x] - v[3 * a + x]), l = Math.hypot(...d);
              const line = add(`LINE('',#${pointOf(a)},#${add(`VECTOR('',#${add(`DIRECTION('',${three(d.map((x) => x / l), 9)})`)},1.)`)})`);
              edges.set(key, (e = { id: add(`EDGE_CURVE('',#${vertexOf(a)},#${vertexOf(b)},#${line},.T.)`), from: a }));
            }
            return `#${add(`ORIENTED_EDGE('',*,*,#${e.id},.${e.from === a ? 'T' : 'F'}.)`)}`;
          });
          return `#${add(`${i ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',#${add(`EDGE_LOOP('',(${sides}))`)},.T.)`)}`;
        });
        const plane = add(`PLANE('',#${add(`AXIS2_PLACEMENT_3D('',#${pointOf(f.loops[0][0])},#${add(`DIRECTION('',${three(f.n, 15)})`)},$)`)})`);
        return `#${add(`ADVANCED_FACE('',(${bounds}),#${plane},.T.)`)}`;
      });
      return add(`${open ? 'OPEN' : 'CLOSED'}_SHELL('',(${list}))`);
    });
    if (open) items.push(add(`SHELL_BASED_SURFACE_MODEL('${text(name)}',(${made.map((s) => `#${s}`)}))`));
    else if (made.length === 1) items.push(add(`MANIFOLD_SOLID_BREP('${text(name)}',#${made[0]})`));
    else items.push(add(`BREP_WITH_VOIDS('${text(name)}',#${made[0]},(${made.slice(1).map((s) => `#${add(`ORIENTED_CLOSED_SHELL('',*,#${s},.T.)`)}`)}))`));
  }
  const kind = solids.every((s) => s.open) ? 'MANIFOLD_SURFACE_SHAPE_REPRESENTATION' : 'ADVANCED_BREP_SHAPE_REPRESENTATION';
  add(`SHAPE_DEFINITION_REPRESENTATION(#${shape},#${add(`${kind}('',(${items.map((i) => `#${i}`)}),#${context})`)})`);
  out.push(held.join('\n'));
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('mesh'),'2;1');\nFILE_NAME('','',(''),(''),'','schmishape','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${out.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}
