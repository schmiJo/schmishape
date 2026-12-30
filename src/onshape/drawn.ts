import { DIGITS, idParts, stepOf } from './links';
import type { Counted, Known } from './steps';
import type { Json } from './sketch';

/** What a sketch's curves and points are called in Onshape, in the order it numbers them. */
function numbered(f: Json): { edges: string[]; vertices: string[]; points: string[] } {
  const edges: string[] = [], vertices: string[] = [], points: string[] = [];
  for (const e of f.entities ?? []) {
    const kind = String(e.geometry?.btType ?? e.btType ?? '');
    if (kind.startsWith('BTMSketchPoint')) { points.push(e.entityId); continue; }
    // How many curves a text or a spline's handles count for isn't known, so nothing after them is either.
    if (!/^BTCurveGeometry(Line|Circle|Ellipse)/.test(kind)) return { edges, vertices, points: [] };
    // What trimming left of a construction arc has no number: going by the holes that were drawn from the points after two of them.
    if (e.isConstruction && /\.trimOffspring$/.test(e.entityId) && !kind.startsWith('BTCurveGeometryLine')) continue;
    edges.push(e.entityId);
    // A whole circle has no ends.
    if (String(e.btType).startsWith('BTMSketchCurveSegment')) vertices.push(e.startPointId ?? '', e.endPointId ?? '');
    if (!kind.startsWith('BTCurveGeometryLine')) points.push(e.centerId || `${e.entityId}.center`);
  }
  return { edges, vertices, points };
}

/** The number within its step that an id ends with. */
const numberOf = (id: string) => [...id.slice(1 + idParts(id)!.step.length)].reduce((n, c, i) => n + DIGITS.indexOf(c) * 64 ** i, 0);

/**
 * Names for what only its short id tells of, where that's something drawn in a sketch. Those are numbered as they're drawn:
 * each curve has one number as an edge and two for its ends, and after all the ends come the points and the middles of what's round.
 */
export function drawnNames(features: Json[], known: Map<number, Known>, counted: Map<number, Counted>): (id: string) => Json | null {
  const sketches = new Map<string, Json>(features.filter((f) => f.featureType === 'newSketch').map((f) => [f.featureId, f])), wires = new Map<number, string>();
  for (const [step, k] of known) if (sketches.has(k.feature) && ['wireOp', 'imprint'].includes(k.operation)) wires.set(k.operation === 'wireOp' ? step : step - 1, k.feature);
  const seen = new Set(wires.values());
  for (const [step, c] of [...counted].sort((a, b) => a[0] - b[0])) if (c.sure && sketches.has(c.feature) && !seen.has(c.feature)) { wires.set(step, c.feature); seen.add(c.feature); }
  const lists = new Map<string, ReturnType<typeof numbered>>();
  return (id) => {
    const parts = idParts(id), feature = parts && wires.get(stepOf(id)!);
    if (!parts || !feature || parts.kind > 1) return null;
    if (!lists.has(feature)) lists.set(feature, numbered(sketches.get(feature)!));
    const { edges, vertices, points } = lists.get(feature)!, n = Math.floor(numberOf(id) / 4), entity = parts.kind ? edges[n] : [...vertices, ...points][n];
    return entity ? { queryType: 'SKETCH_ENTITY', entityType: parts.kind ? 'EDGE' : 'VERTEX', operationId: [`${feature}.wireOp`], sketchEntityId: entity } : null;
  };
}
