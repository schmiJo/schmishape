import './variables.css';
import { createEffect, createSignal, onCleanup, onMount, Show, untrack, createMemo, on } from 'solid-js';
import { beginSketch, fitView, letHeldGo, setView } from '../commands';
import { importFile } from '../files';
import { CONSTRAINTS } from './ToolBar';
import { covered } from './layout';
import { errorPlace, smoothOn, lentColor, shapeAlone, planeKey, curvesClicked, togglePathCurve, takesOpenCurves, pickWholeSketch, activeDef, setValue, pickPlace, addPicks, addRegions, applyPickMask, canonical, dialogFeature, editFeature, flatFace, surfaceRef, pickAxisLine, pickAxisRef, pickRef, pickTakesPlanes, quadPickable, refOfPlaneQuad, regionPicksShown, regionsTakeFaces, toggleSection, pickBase, pickField, pickKey, pickKind, pickLimit, previewBase, showingFinal, startFeature, takesRegions, togglePick, toggleRegion, values, featureOfFace, cornerStartsPlane, startPlaneAt } from '../features/dialog';
import { axisLine, REF_KINDS } from '../features/defs';
import { centerSpot, faceSpot, corners, edgesPicked, facesPicked, lineWhere, lineWords, pathWords, pointWhere, pointWords, selectText, sketchCurveSegments, sketchesIn, sketchLineSpots, sketchPointSpots, type LineSpot, type PointSpot } from '../features/refs';
import { edgeWord, faceWord, fmtNum } from '../features/words';
import { cancelSketch, editSketch, finishSketch, hiddenSketchIds, looksAtSketch, normalTo, onFace, session, sketchLinksOf, startSketch, visibleSketches } from '../sketch/controller';
import { drawn, toLocal, PLANES, planeOnFace, polyline, toWorld, type Plane, type V2 } from '../sketch/geometry';
import { DEFAULT_PLANES, FEATURE_QUAD, frameOfInfo, hiddenPlanes, planeFrame, outOfSight, quadOfRef, setPlanesHidden, sketchPlane, togglePlanes, toggleShown } from '../store/planes';
import { drawLitDimensions, litDimensions } from '../sketch/lit';
import { facesOf } from '../assembly/store';
import { dimWorked, gapText } from '../sketch/dimension';
import { boxFrom, crosses, holds, takesArea, within, type Rect } from '../viewport/boxed';
import { EdgeLook, type Seen } from '../viewport/seen';
import { drawSketch } from '../sketch/overlay';
import { cornersOf } from '../sketch/pictures';
import type { SketchPicture } from '../sketch/links';
import { workedOut } from '../store/worked';
import { SizeClash, SizeFields } from './SizeFields';
import { measureLine } from './Measure';
import { printMarks } from '../print/check';
import { pointAt, pointerIn, thickness, viewDrawn } from '../print/colors';
import { ThicknessTip } from './ThicknessBar';
import { setSection } from '../store/section';
import { setFlatBody, setFlatOpen, sheetParts } from '../store/sheetmetal';
import { sketchesCut } from '../sketch/cuts';
import { clickable, closesItself, cutBy, entitiesOf, sketchLines, sketchTexts, wholeSketch, type RegionPick, type SketchRegion } from '../sketch/regions';
import { openAround } from '../sketch/ends';
import type { MeshData } from '../engine/client';
import { ALLOY, tintsOf } from '../features/tints';
import { madeBy as bodyOf } from '../features/apart';
import { type PlaneInfo, deleteParts, doc, edgeList, faceList, flushAutosave, listsNow, mesh, namedValues, numberOr, opens, partLooks, setCutters, sketchRegions, type EdgeInfo, type FaceInfo } from '../store/doc';
import { placing } from '../assembly/placing';
import { extraDraft, mateDraft, offsetAt, selectedMate } from '../assembly/store';
import { asmBox, asmClick, asmDown, asmHover, asmMenu, asmMove, asmUp, clearSpots, drawAssemblyOverlay, noteAsmShift } from '../assembly/interaction';
import { placingLeft } from '../assembly/placing';
import { inAssembly, inDrawing } from '../store/tabs';
import { answered } from '../ai/bridge';
import { madeBy } from '../features/made';
import { selectedCurve, selectedParts, setSelectedCurve, toast, lit, hoveredFeature, setSketchesHidden, displayMode, setAppearanceFor, lookPreview, clearSelection, glProblem, hiddenParts, hoverPlane, mode, carryHidden, showAllParts, selectedFeature, selectedFeatures, selectedGeometry, selectedRegions, selection, setGlProblem, setHiddenParts, setHoverPlane, setHoverText, setMode, setSelectedFeature, setSelectedGeometry, setSelectedPart, setSelectedRegions, setSelection, sketchesHidden } from '../store/ui';
import { desktop } from '../desktop';
import { setMassOpen } from './MassPanel';
import { FONT } from '../viewport/font';
import { previewOpen, shown as tried } from '../preview/store';
import type { Placed } from '../preview/scene';
import { setFrame, view } from '../viewport/instance';
import { Refiner } from '../viewport/refine';
import { DARK, LIGHT, Renderer, type PickHit } from '../viewport/renderer';
import { add, cross, dot, normalize, scale, sub, type V3 } from '../viewport/math';
import { shownBox } from '../viewport/shown';
import { noteItem } from '../remarks/ui';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { dark, onTheme } from './theme';
import { ViewCube } from './ViewCube';
import { keysOf } from '../shortcuts';

/** What's written and drawn over the view: marks, lines, the names of planes, sizes at an arrow, and what sets them off from what's behind. */
let MARK: string, INK: string, PLANE_INK: string, SIZE_INK: string, HALO: string;
onTheme((dark) => { [MARK, INK, PLANE_INK, SIZE_INK, HALO] = dark ? ['#FFB61E', '#E3E6E8', '#93B3DE', '#FFCB70', '#16191B'] : ['#D97E00', '#1C2227', '#4A71A6', '#7a4a00', '#FFFFFF']; });

function describeFace(f?: FaceInfo) {
  return f ? `${faceWord(f.surface)}  ${fmtNum(f.area)} mm²` : '';
}
function describeEdge(e?: EdgeInfo) {
  return e ? `${edgeWord(e.curve)}  ${fmtNum(e.length)} mm` : '';
}

/** A closed area of a sketch on show, where it is in the view's list of them. */
interface ShownRegion { sketch: number; sketchName: string; plane: Plane; region: SketchRegion }
function describeRegion(r?: ShownRegion) {
  return r ? `Sketch region  ${r.sketchName}  ${fmtNum(r.region.area)} mm²` : '';
}

/**
 * A plane's name, lying in the plane at its corner, so it turns and scales with it. The view is orthographic, so
 * the plane maps to the screen by one affine transform. Seen from behind or upside down it flips to stay readable.
 */
/**
 * Which corner each plane's label went in, by name, from the last view that held still. Finding a corner clear of the
 * part reads the pick buffer, which waits on the GPU and, while the view moves, redraws it every frame: with a large
 * model that stalls for seconds. So while the view moves the labels keep their corners, and they're chosen again once it
 * settles.
 */
const labelCorner = new Map<string, number | null>();
let viewKey = '';
let viewSince = 0;
let settleTimer = 0;
const SETTLE_MS = 160;

/** Whether the view has held still long enough to choose corners again. It asks for one more frame once it has. */
function viewSettled(renderer: Renderer) {
  const c = renderer.camera;
  const key = `${c.target.join()}|${c.rot.join()}|${c.halfH}|${c.width}|${c.height}`;
  const now = performance.now();
  if (key !== viewKey) {
    viewKey = key;
    viewSince = now;
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => renderer.invalidate(), SETTLE_MS + 10);
    return false;
  }
  return now - viewSince >= SETTLE_MS;
}

function drawPlaneLabel(ctx: CanvasRenderingContext2D, renderer: Renderer, name: string, plane: Plane, half: number, anyCorner = false, choose = true) {
  const cam = renderer.camera;
  const r = cam.right(), u = cam.up();
  const pxPerMm = cam.height / (cam.halfH * 2);
  const heightMm = half * 0.06;
  if (heightMm * pxPerMm < 6) return;
  const flat = (v: V3): [number, number] => [dot(v, r) * pxPerMm, -dot(v, u) * pxPerMm];
  const fontPx = 40;
  const k = heightMm / fontPx;
  const neg = (v: V3): V3 => scale(v, -1);
  let across = plane.x;
  let down = neg(plane.y);
  const a0 = flat(across), d0 = flat(down);
  if (a0[0] * d0[1] - a0[1] * d0[0] < 0) down = plane.y;
  if (flat(across)[0] < 0) {
    across = neg(across);
    down = neg(down);
  }
  const pad = half * 0.04;
  const ex = flat(across), ey = flat(down);
  ctx.font = `400 ${fontPx}px ${FONT}`;
  const wide = (ctx.measureText(name).width / fontPx) * heightMm;
  // The top left corner as you look at it, and for a plane feature, whichever other corner is clear of the part.
  const spots: [number, number][] = anyCorner ? [[-1, -1], [1, -1], [-1, 1], [1, 1]] : [[-1, -1]];
  const at = (i: number) => {
    const [a, b] = spots[i];
    const from = add(add(plane.origin, scale(across, a * (half - pad) - (a > 0 ? wide : 0))), scale(down, b * (half - pad) - (b > 0 ? heightMm : 0)));
    const [sx, sy] = cam.project(from);
    const middle = (t: number) => [sx + (ex[0] * k * fontPx * t) + (ey[0] * k * fontPx) / 2, sy + (ex[1] * k * fontPx * t) + (ey[1] * k * fontPx) / 2];
    return { sx, sy, middle };
  };
  const onScreen = (x: number, y: number) => x >= 0 && y >= 0 && x <= cam.width && y <= cam.height;
  let corner: number | null;
  if (choose || !labelCorner.has(name)) {
    // Painted on top of everything, so it only shows where it isn't lying across the part.
    corner = spots.findIndex((_, i) => [0, 1, 2].every((t) => { const [x, y] = at(i).middle(t); return onScreen(x, y) && !renderer.overModel(x, y); }));
    if (corner < 0) corner = null;
    labelCorner.set(name, corner);
  } else corner = labelCorner.get(name) ?? null;
  if (corner === null || corner >= spots.length) return;
  const { sx: cx, sy: cy, middle } = at(corner);
  if (!choose && ![0, 1, 2].every((t) => onScreen(middle(t)[0], middle(t)[1]))) return;
  const clear = [cx, cy];
  const [sx, sy] = clear;
  const d = renderer.dpr;
  ctx.setTransform(d * ex[0] * k, d * ex[1] * k, d * ey[0] * k, d * ey[1] * k, d * sx, d * sy);
  ctx.font = `400 ${fontPx}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = PLANE_INK;
  ctx.fillText(name, 0, 0);
}

const seesThrough = (r: Renderer) => r.displayMode === 'translucent' || r.displayMode === 'wireframe';

/** Whether any of a sketch region in the box is in sight, looked at in places all over it. */
function areaShows({ plane, region }: ShownRegion, b: Rect, see: Seen, renderer: Renderer): boolean {
  const [outer, ...holes] = region.loops, N = 32;
  const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  let looked = false;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p: [number, number] = [x + (w * (i + 0.5)) / N, y + (h * (j + 0.5)) / N];
    if (!within(outer, p) || holes.some((l) => within(l, p))) continue;
    const at = toWorld(plane, p);
    if (!holds(b, renderer.camera.project(at))) continue;
    looked = true;
    if (see.shows(at)) return true;
  }
  // One too thin to be looked at that way is taken as it is.
  return !looked;
}

/** The faces and edges a box takes: those all inside it, or drawn from right to left, those it touches. What's hidden isn't there to take, and with `inSight` neither is what lies behind something. */
function withinBox(m: MeshData | null, renderer: Renderer, b: Rect, hidden: MeshData['parts'] = [], inSight = false) {
  if (!m || !m.indices.length) return null;
  const cam = renderer.camera;
  const r = cam.right(), u = cam.up(), t = cam.target;
  const k = cam.height / (cam.halfH * 2);
  const at = (from: ArrayLike<number>, o: number): [number, number] => {
    const dx = from[o] - t[0], dy = from[o + 1] - t[1], dz = from[o + 2] - t[2];
    return [cam.width / 2 + (dx * r[0] + dy * r[1] + dz * r[2]) * k, cam.height / 2 - (dx * u[0] + dy * u[1] + dz * u[2]) * k];
  };
  const faceOut = new Uint8Array(m.faces), faceHit = new Uint8Array(m.faces);
  const edgeOut = new Uint8Array(m.edges), edgeHit = new Uint8Array(m.edges);
  if (b.touch) {
    for (let i = 0; i < m.indices.length; i += 3) {
      const f = m.faceIds[m.indices[i]];
      if (faceHit[f]) continue;
      if (takesArea(b, [[0, 1, 2].map((j) => at(m.positions, m.indices[i + j] * 3))])) faceHit[f] = 1;
    }
  } else {
    faceHit.fill(1);
    for (let v = 0; v < m.faceIds.length; v++) if (!holds(b, at(m.positions, v * 3))) faceOut[m.faceIds[v]] = 1;
  }
  for (let i = 0; i < m.segmentIds.length; i++) {
    const e = m.segmentIds[i], from = at(m.segments, i * 6), to = at(m.segments, i * 6 + 3);
    if (!b.touch || crosses(b, from, to)) edgeHit[e] = 1;
    if (!b.touch && !(holds(b, from) && holds(b, to))) edgeOut[e] = 1;
  }
  for (const p of hidden) {
    for (const f of p.faces) faceOut[f] = 1;
    for (const e of p.edges) edgeOut[e] = 1;
  }
  // Where the view lets one see through the parts, all of it is in sight.
  const see = inSight && !seesThrough(renderer) ? renderer.seenIn(b) : null;
  if (see) {
    const faces = see.faces(b);
    for (let f = 0; f < m.faces; f++) if (!faces.has(f)) faceOut[f] = 1;
    if (renderer.displayMode !== 'hidden-edges') {
      const look = new EdgeLook(see, cam, b, m.edges);
      const place = (o: number): V3 => [m.segments[o], m.segments[o + 1], m.segments[o + 2]];
      for (let i = 0; i < m.segmentIds.length; i++) {
        const e = m.segmentIds[i];
        if (edgeHit[e] && !edgeOut[e]) look.along(e, place(i * 6), place(i * 6 + 3));
      }
      for (let e = 0; e < m.edges; e++) if (!look.has(e)) edgeOut[e] = 1;
    }
  }
  const taken = (hit: Uint8Array, out: Uint8Array) => [...hit.keys()].filter((i) => hit[i] && !out[i]);
  return { faces: taken(faceHit, faceOut), edges: taken(edgeHit, edgeOut) };
}

/** The first point on the model under a pixel, with the surface's normal there. The view is orthographic, so every ray runs the same way. */
function surfaceHit(m: MeshData | null, renderer: Renderer, x: number, y: number, hidden = new Set(m ? hiddenPartFaces(m) : [])): { point: V3; normal: V3 } | null {
  if (!m || !m.indices.length) return null;
  const cam = renderer.camera;
  const o = cam.unproject(x, y), d = scale(cam.back(), -1);
  const p = m.positions, idx = m.indices, nor = m.normals;
  let best = Infinity, bi = -1, bu = 0, bv = 0;
  for (let i = 0; i < idx.length; i += 3) {
    if (hidden.size && hidden.has(m.faceIds[idx[i]])) continue;
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
    const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = o[0] - p[a], ty = o[1] - p[a + 1], tz = o[2] - p[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (t < best) {
      best = t;
      bi = i;
      bu = u;
      bv = v;
    }
  }
  if (bi < 0) return null;
  const w = 1 - bu - bv;
  const a = idx[bi] * 3, b = idx[bi + 1] * 3, c = idx[bi + 2] * 3;
  const normal = normalize([w * nor[a] + bu * nor[b] + bv * nor[c], w * nor[a + 1] + bu * nor[b + 1] + bv * nor[c + 1], w * nor[a + 2] + bu * nor[b + 2] + bv * nor[c + 2]]);
  return { point: add(o, scale(d, best)), normal };
}

/** `#rrggbb` as three numbers from 0 to 1. */
const hexColor = (hex: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : null;
};

const hiddenPartFaces = (m: MeshData) => [...hiddenParts()].flatMap((i) => m.parts[i]?.faces ?? []);

/** Where a rotation turns, the way Onshape picks it: the model under the cursor when the drag starts, or the model's center from empty space. */
export function rotationPivot(m: MeshData | null, renderer: Renderer, x: number, y: number, hidden?: Set<number>): V3 {
  if (!m || !m.indices.length) return [0, 0, 0];
  const { min, max } = (!hidden && shownBox(m)) || m;
  return surfaceHit(m, renderer, x, y, hidden)?.point ?? [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

function drawOrigin(ctx: CanvasRenderingContext2D, renderer: Renderer, selected: boolean) {
  const d = renderer.dpr;
  const [x, y] = renderer.camera.project([0, 0, 0]);
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.strokeStyle = selected ? MARK : INK;
  ctx.fillStyle = selected ? MARK : INK;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 1.2, 0, Math.PI * 2);
  ctx.fill();
}


/**
 * The points and sketch lines a box has picked, and the one under the pointer, drawn over the view. Points that go in
 * order, as a three-point plane's, carry their number.
 */
function drawMarks(ctx: CanvasRenderingContext2D, renderer: Renderer, marks: Marks) {
  const d = renderer.dpr;
  const cam = renderer.camera;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.lineCap = 'round';
  const line = ([a, b]: [V3, V3], width: number, alpha: number) => {
    const [ax, ay] = cam.project(a), [bx, by] = cam.project(b);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = MARK;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  };
  for (const l of marks.lines) line(l, 3, 1);
  if (marks.hoverLine) line(marks.hoverLine, 2.5, 0.6);
  for (const l of marks.hoverLines ?? []) line(l, 2.5, 0.6);
  ctx.globalAlpha = 1;
  ctx.font = `600 11px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  marks.points.forEach((p, i) => {
    const [x, y] = cam.project(p);
    ctx.fillStyle = MARK;
    ctx.strokeStyle = HALO;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (marks.numbered) {
      ctx.lineWidth = 3;
      ctx.strokeText(String(i + 1), x + 6, y - 4);
      ctx.fillText(String(i + 1), x + 6, y - 4);
    }
  });
  if (marks.hoverPoint) {
    const [x, y] = cam.project(marks.hoverPoint);
    ctx.strokeStyle = MARK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Where something is, ringed, however much of the part is before it: what's wrong with a feature, or a place of a print check. */
function drawRing(ctx: CanvasRenderingContext2D, renderer: Renderer, p: V3) {
  const d = renderer.dpr, [x, y] = renderer.camera.project(p);
  ctx.setTransform(d, 0, 0, d, 0, 0);
  for (const [color, width] of [[HALO, 5], [MARK, 2.5]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** A measured distance, dotted between its two nearest points, as Onshape draws it. */
function drawMeasureLine(ctx: CanvasRenderingContext2D, renderer: Renderer, [a, b]: [V3, V3]) {
  const d = renderer.dpr;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  const [ax, ay] = renderer.camera.project(a), [bx, by] = renderer.camera.project(b);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = MARK;
  ctx.fillStyle = MARK;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const [x, y] of [[ax, ay], [bx, by]]) {
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The middle of some regions of a sketch, by area, in its own coordinates. */
function regionsMiddle(regions: SketchRegion[]): V2 | null {
  let area = 0, cx = 0, cy = 0;
  for (const r of regions) {
    const loop = r.loops[0];
    let a = 0, x = 0, y = 0;
    for (let i = 0; i < loop.length; i++) {
      const [x0, y0] = loop[i], [x1, y1] = loop[(i + 1) % loop.length];
      const c = x0 * y1 - x1 * y0;
      a += c;
      x += (x0 + x1) * c;
      y += (y0 + y1) * c;
    }
    if (Math.abs(a) < 1e-12) continue;
    cx += x / 3;
    cy += y / 3;
    area += a;
  }
  return Math.abs(area) > 1e-12 ? [cx / area, cy / area] : null;
}

/** Onshape's arrow on a blind extrude, from where it starts to where it ends: dragging its head sets the depth. */
interface Arrow { from: V3; dir: V3; depth: number; symmetric: boolean; hot: boolean; key: string; signed?: boolean }
const arrowTip = (a: Arrow): V3 => add(a.from, scale(a.dir, a.symmetric ? a.depth / 2 : a.depth));

function drawArrow(ctx: CanvasRenderingContext2D, renderer: Renderer, a: Arrow) {
  const d = renderer.dpr;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  const cam = renderer.camera;
  const [fx, fy] = cam.project(a.from);
  const [tx, ty] = cam.project(arrowTip(a));
  let ux = tx - fx, uy = ty - fy;
  const len = Math.hypot(ux, uy);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = MARK;
  ctx.fillStyle = MARK;
  ctx.lineWidth = a.hot ? 2.5 : 1.75;
  if (len >= 16) {
    ux /= len;
    uy /= len;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    // The head, past the end, so it doesn't cover the face it ends at.
    const s = a.hot ? 13 : 11;
    const hx = tx + ux * s, hy = ty + uy * s;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(tx - uy * s * 0.42, ty + ux * s * 0.42);
    ctx.lineTo(tx + uy * s * 0.42, ty - ux * s * 0.42);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(fx, fy, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `600 11px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const text = `${fmtNum(a.depth)} mm`;
  const lx = tx + (len >= 16 ? -uy : 0) * 16 + 10, ly = ty + (len >= 16 ? ux : 0) * 16;
  ctx.lineWidth = 3;
  ctx.strokeStyle = HALO;
  ctx.strokeText(text, lx, ly);
  ctx.fillStyle = SIZE_INK;
  ctx.fillText(text, lx, ly);
}

/**
 * Onshape's arc on a revolve: from the profile's middle round the axis, as far as it turns, with a head to drag. A point
 * on it is foot + u cos θ + v sin θ, turning right-handed about the axis.
 */
interface Turn { foot: V3; u: V3; v: V3; degrees: number; hot: boolean }
const turnAt = (t: Turn, deg: number): V3 => {
  const a = (deg * Math.PI) / 180;
  return add(t.foot, add(scale(t.u, Math.cos(a)), scale(t.v, Math.sin(a))));
};

function drawTurn(ctx: CanvasRenderingContext2D, renderer: Renderer, t: Turn) {
  const d = renderer.dpr;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  const cam = renderer.camera;
  const n = Math.max(8, Math.ceil(Math.abs(t.degrees) / 4));
  ctx.globalAlpha = 1;
  ctx.strokeStyle = MARK;
  ctx.fillStyle = MARK;
  ctx.lineWidth = t.hot ? 2.5 : 1.75;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  const [ax, ay] = cam.project(t.foot), [bx, by] = cam.project(turnAt(t, 0));
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const [x, y] = cam.project(turnAt(t, (t.degrees * i) / n));
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.stroke();
  const [ex, ey] = cam.project(turnAt(t, t.degrees));
  const [px, py] = cam.project(turnAt(t, t.degrees - Math.sign(t.degrees || 1) * 2));
  let ux = ex - px, uy = ey - py;
  const len = Math.hypot(ux, uy) || 1;
  ux /= len;
  uy /= len;
  const s = t.hot ? 13 : 11;
  ctx.beginPath();
  ctx.moveTo(ex + ux * s, ey + uy * s);
  ctx.lineTo(ex - uy * s * 0.42, ey + ux * s * 0.42);
  ctx.lineTo(ex + uy * s * 0.42, ey - ux * s * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.font = `600 11px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const text = `${fmtNum(t.degrees)}°`;
  ctx.lineWidth = 3;
  ctx.strokeStyle = HALO;
  ctx.strokeText(text, ex + 14, ey - 10);
  ctx.fillStyle = SIZE_INK;
  ctx.fillText(text, ex + 14, ey - 10);
}

interface Marks { points: V3[]; numbered: boolean; lines: [V3, V3][]; hoverPoint: V3 | null; hoverLine: [V3, V3] | null; hoverLines?: [V3, V3][] }

/** Where a point lands on a plane, seen straight along its normal. */
const ontoPlane = (p: V3, origin: V3, normal: V3) => sub(p, scale(normal, dot(sub(p, origin), normal)));

function GlNotice(props: { problem: 'missing' | 'lost' }) {
  const inEditor = /\bCode\/\d|Electron/.test(navigator.userAgent);
  const [copied, setCopied] = createSignal(false);
  let address!: HTMLInputElement;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
    } catch {
      // Embedded previews often refuse the clipboard. Selecting it leaves Ctrl C one key away.
      address.focus();
      address.select();
    }
  };
  return (
    <div class="gl-notice" data-testid="gl-missing" onPointerDown={(e) => e.stopPropagation()}>
      <Show when={props.problem === 'missing'} fallback={<><h3>The graphics driver stopped responding</h3><p>Your part is saved. It comes back here as soon as the driver does.</p></>}>
        <h3>This window can’t draw 3D</h3>
        <Show when={!desktop} fallback={<p>The graphics driver isn’t providing WebGL2, which schmishape needs to draw the model. Updating the driver usually helps.</p>}>
          <p>{inEditor ? 'VS Code’s built-in preview has graphics turned off, so the model can’t be drawn here.' : 'This browser isn’t providing WebGL2, which schmishape needs to draw the model.'} Open this address in Chrome, Edge or Firefox instead:</p>
          <div class="gl-address">
            <input ref={address} readOnly value={location.href} aria-label="Address to open" onFocus={(e) => e.currentTarget.select()} />
            <button class="btn" onClick={copy}>{copied() ? 'Copied' : 'Copy'}</button>
            <a class="btn primary" href={location.href} target="_blank" rel="noopener">Open in browser</a>
          </div>
        </Show>
      </Show>
    </div>
  );
}

/**
 * Where a plane feature's square is drawn. A plane through a point is centred on it, and one through three on the middle
 * of them. An offset or mid plane of Top,
 * Front or Right lines up with them, and one of a face sits over the middle of the model, where the face is.
 */
function planeCenter(f: any, frame: Plane, modelCenter: V3 | null): V3 {
  const t = f.plane_type;
  // Three points: the middle of them, so all three are on the square.
  if (t === 'three_point') {
    const at = (f.points ?? []).map((p: unknown) => pointWhere(p));
    if (at.length === 3 && at.every((p: V3 | null) => p)) return ontoPlane(scale(add(add(at[0], at[1]), at[2]), 1 / 3), frame.origin, frame.z);
  }
  if (t !== 'offset' && t !== 'mid_plane') return frame.origin;
  const refs = [f.plane, ...(f.planes ?? []), ...(f.points ?? [])].filter((x) => x !== undefined);
  if (!modelCenter || refs.every((r) => (DEFAULT_PLANES as readonly unknown[]).includes(r) || r === 'origin')) return frame.origin;
  return ontoPlane(modelCenter, frame.origin, frame.z);
}

export function Viewport() {
  let host!: HTMLDivElement;
  let glCanvas!: HTMLCanvasElement;
  let overlay!: HTMLCanvasElement;
  let dimInput: HTMLInputElement | undefined;
  const [hoverHit, setHoverHit] = createSignal<PickHit | null>(null);
  /** The line of a revolve's sketch under the pointer, while the axis box takes clicks. */
  const [hoverLine, setHoverLine] = createSignal<string | null>(null);
  const [cursor, setCursor] = createSignal('');
  const [box, setBox] = createSignal<Rect | null>(null);
  const [context, setContext] = createSignal<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
  const [shownRegions, setShownRegions] = createSignal<ShownRegion[]>([]);
  /** The point or sketch line a box taking points or lines would pick, under the pointer. */
  const [hoverRef, setHoverRef] = createSignal<{ point?: V3; line?: [V3, V3]; lines?: [V3, V3][] } | null>(null);
  /** A sketch an extrude has nothing of yet, hidden by its eye to get at the face it lies on. */
  const unpicked = (id: unknown) => regionsTakeFaces() && typeof id === 'number' && hiddenSketchIds().includes(id) && !regionPicksShown().some((p) => p.sketch === id);
  // A used sketch stays on show while it's chosen in a dialog, or one of its regions, points or lines is, or while one of
  // its regions is selected.
  const alsoShown = (): (number | null | undefined)[] => (activeDef() ? [unpicked(values.sketch) ? null : values.sketch, ...regionPicksShown().flatMap((p) => [p.sketch, ...cutBy(p.id)]), ...(values.guides ?? []), ...sketchesIn(Object.values({ ...values }))] : [selectedRegions()?.sketch, ...(lit()?.features ?? [])]);
  let renderer!: Renderer;
  let labels: { name: string; plane: Plane; half: number; anyCorner?: boolean }[] = [];
  let marks: Marks | null = null;
  /** The faces the feature selected in the list made, by the mesh's numbers. */
  const [featureFaces, setFeatureFaces] = createSignal<number[]>([]);
  createEffect(() => {
    const id = hoveredFeature(), ids = id !== null ? [id] : lit()?.features ?? selectedFeatures();
    mesh();
    const made = doc.features.filter((x) => ids.includes(x.id) && !['constrained_sketch', 'sketch', 'plane'].includes(x.type)).map((x) => `f${x.id}:`);
    if (!made.length) {
      setFeatureFaces([]);
      return;
    }
    let live = true;
    onCleanup(() => { live = false; });
    void faceList().then((list) => {
      if (live) setFeatureFaces(list.flatMap((x, i) => (made.some((m) => x.name.startsWith(m)) ? [i] : [])));
    });
  });
  let arrow: Arrow | null = null;
  let arrowHot = false;
  let turn: Turn | null = null;
  let turnHot = false;
  let lastMesh: unknown = null;
  let lastDrawn: unknown = null;
  /** The mesh the renderer has: the model, or only what a feature adds, over the model before it. */
  const onShow = () => shapeAlone() ?? mesh();
  let hadSolid = false;
  let planeSize = 50;
  let partCount = 0;
  let partNames: string[] = [];

  onMount(() => {
    try {
      renderer = new Renderer(glCanvas);
    } catch {
      setGlProblem('missing');
      return;
    }
    // A driver reset wipes everything on the GPU. Reloading rebuilds it all from the autosave.
    glCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      flushAutosave();
      setGlProblem('lost');
    });
    // What Claude has asked for is finished and answered first, for as long as anyone would wait.
    glCanvas.addEventListener('webglcontextrestored', () => void Promise.race([answered(), new Promise((r) => setTimeout(r, 20_000))]).then(() => location.reload()));
    view.renderer = renderer;
    const refiner = (view.refiner = new Refiner(renderer));
    renderer.camera.margins = covered;
    view.redraw = () => {
      renderer.dirty = true;
    };
    const ctx = overlay.getContext('2d')!;
    // The overlay is only touched while it has something to show. Leaving a sketch resets it outright and
    // hides it, so a part can never show a leftover frame of a sketch on top of it.
    let painted = false;
    let wasSketching = false;
    renderer.afterRender = () => {
      setFrame((n) => n + 1);
      viewDrawn();
      refiner.drawn();
      const s = session();
      const origin = !outOfSight('origin');
      if (wasSketching && !s) overlay.width = Math.round(renderer.camera.width * renderer.dpr);
      wasSketching = !!s;
      const measured = !s && !activeDef() ? printMarks()?.line ?? measureLine() : null;
      const ringed = s ? null : activeDef() ? errorPlace() : printMarks()?.at ?? null;
      if (s || ringed || labels.length || origin || inAssembly() || marks || arrow || turn || measured || litDimensions().length) {
        const d = renderer.dpr;
        overlay.style.display = '';
        ctx.setTransform(d, 0, 0, d, 0, 0);
        ctx.clearRect(0, 0, renderer.camera.width, renderer.camera.height);
        const settled = labels.length ? viewSettled(renderer) : true;
        // While a document is being opened the kernel's answers go first, and looking for a free corner would hold them up.
        for (const l of labels) if (!opens() || labelCorner.has(l.name)) drawPlaneLabel(ctx, renderer, l.name, l.plane, l.half, l.anyCorner, settled && !opens());
        if (s) {
          ctx.setTransform(d, 0, 0, d, 0, 0);
          drawSketch(ctx, s);
          s.placeSizes();
        } else if (origin) drawOrigin(ctx, renderer, selectedGeometry() === 'origin');
        if (marks && !s) drawMarks(ctx, renderer, marks);
        if (arrow && !s) drawArrow(ctx, renderer, { ...arrow, hot: arrowHot });
        if (turn && !s) drawTurn(ctx, renderer, { ...turn, hot: turnHot });
        if (!s) drawLitDimensions(ctx);
        if (measured) drawMeasureLine(ctx, renderer, measured);
        if (ringed) drawRing(ctx, renderer, ringed);
        if (inAssembly()) drawAssemblyOverlay(ctx);
        painted = true;
      } else if (painted) {
        overlay.width = Math.round(renderer.camera.width * renderer.dpr);
        overlay.style.display = 'none';
        painted = false;
      }
      view.redrawCube();
    };
    const fit = () => {
      const box = host.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.resize(box.width, box.height, dpr);
      overlay.width = Math.round(box.width * dpr);
      overlay.height = Math.round(box.height * dpr);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    fit();
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = host.getBoundingClientRect();
      renderer.camera.zoomAt(Math.exp(e.deltaY * (e.ctrlKey ? 0.012 : 0.0016)), e.clientX - b.left, e.clientY - b.top);
      renderer.invalidate();
    };
    host.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => {
      ro.disconnect();
      host.removeEventListener('wheel', wheel);
      refiner.dispose();
      renderer.dispose();
    });

    createEffect(on(opens, (o) => { if (!o) renderer.invalidate(); }, { defer: true }));
    // The solid, and what's lit on it. One effect, so a new mesh never misses its highlights.
    createEffect(() => {
      const m = mesh(), d = onShow();
      if (d !== lastDrawn) {
        lastDrawn = d;
        renderer.setMesh(d);
      }
      if (m !== lastMesh) {
        // Selected parts go by their place, hidden ones by their names, so a preview that adds or joins parts leaves them be.
        if (m) {
          const names = m.parts.map((p) => p.name);
          untrack(() => carryHidden(partNames, names));
          partNames = names;
        } else if (!doc.features.length) untrack(showAllParts);
        lastMesh = m;
        untrack(followPoints);
        const has = !!m && m.indices.length > 0;
        // Not while picking regions: fitting to the first one would push the others out of view.
        if (has && !hadSolid && !takesRegions()) fitView();
        // Rolling back to before the first solid hasn't lost it: coming forward again mustn't move the view.
        hadSolid = has || (hadSolid && doc.rollback !== null);
        if ((m?.parts.length ?? 0) !== partCount) {
          partCount = m?.parts.length ?? 0;
          setSelectedPart(null);
        }
      }
      const sel = selection();
      const hit = hoverHit();
      const base = pickBase();
      const key = pickKey();
      const faces = new Map<number, number>();
      const edges = new Map<number, number>();
      // A feature selected in the list lights what it made, as in Onshape.
      if (!activeDef()) for (const i of featureFaces()) faces.set(i, 1);
      if (inAssembly() && lit()) for (const i of [...facesOf(lit()!.instances), ...(lit()!.faces ?? [])]) faces.set(i, 1);
      if (base && pickKind() === 'regions') {
        for (const x of values.faces ?? []) for (const i of facesPicked(x, base.faces)) faces.set(i, 2);
      } else if (base && key && pickKind() !== 'axis') {
        const v = values[key];
        const list: any[] = Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
        const kind = pickKind();
        if (kind === 'edges' || kind === 'path') {
          const chosen = new Set(list.filter((x) => !(x && typeof x.sketch === 'number')).map(canonical));
          const found = new Set<string>();
          base.edges.forEach((e, i) => {
            const c = selectText(e);
            if (chosen.has(c)) { edges.set(i, 2); found.add(c); }
          });
          // Those a file or an AI asked for by a rule, such as every edge of a face.
          if (found.size < chosen.size) for (const x of list) if (!found.has(canonical(x)) && !(x && typeof x.sketch === 'number')) for (const i of edgesPicked(x, base.edges)) edges.set(i, 2);
          // Those that go along with them, lighter.
          if (key === 'edges') for (const i of smoothOn()) if (!edges.has(i)) edges.set(i, 1);
        } else if (kind === 'places') {
          base.faces.forEach((f, i) => { if (f.name === values.face || f.key === values.face) faces.set(i, 2); });
        } else if (kind === 'part' || kind === 'parts') {
          for (const p of base.mesh.parts) if (list.includes(p.name)) p.faces.forEach((i) => faces.set(i, 2));
        } else if (kind === 'features') {
          base.faces.forEach((_, i) => {
            const id = featureOfFace(base, i);
            if (id !== null && list.includes(id)) faces.set(i, 2);
          });
        } else if (kind === 'faces' || kind === 'face' || kind === 'plane' || kind === 'planes') {
          for (const x of list) for (const i of facesPicked(x, base.faces)) faces.set(i, 2);
        } else if (kind === 'edge' || kind === 'line') {
          // A line can be an edge, or the axis of a round face or edge.
          const axes = list.map((r) => (r && typeof r === 'object' && 'axis_of' in r ? r.axis_of : null));
          const faceNames = new Set(axes.filter((a) => typeof a === 'string'));
          const chosen = new Set(list.map((r, i) => canonical(axes[i] ?? r)));
          base.faces.forEach((f, i) => { if (faceNames.has(f.name) || faceNames.has(f.key)) faces.set(i, 2); });
          base.edges.forEach((e, i) => { if (chosen.has(canonical(e.select))) edges.set(i, 2); });
        }
      } else {
        sel.faces.forEach((i) => faces.set(i, 2));
        sel.edges.forEach((i) => edges.set(i, 2));
      }
      const hoverPart = base && hit?.kind === 'face' && (pickKind() === 'part' || pickKind() === 'parts') ? base.mesh.parts.find((p) => p.faces.includes(hit.id)) : null;
      if (hoverPart) hoverPart.faces.forEach((i) => { if (!faces.has(i)) faces.set(i, 1); });
      // Hovering a face, for a mirror or pattern of features, lights everything the feature that made it made.
      const hoverFeature = base && hit?.kind === 'face' && pickKind() === 'features' ? featureOfFace(base, hit.id) : null;
      if (base && hoverFeature !== null) base.faces.forEach((_, i) => { if (!faces.has(i) && featureOfFace(base, i) === hoverFeature) faces.set(i, 1); });
      // What a click wouldn't pick doesn't light up as if it would: a curved face for an extrude or a plane, anything
      // for a point, which is marked on its own, or a face with no axis for a line.
      const kindNow = pickKind();
      const pointing = kindNow === 'point' || kindNow === 'points';
      const faceOff = (i: number) => !!base && ((kindNow === 'regions' && (!regionsTakeFaces() || !flatFace(base, i))) || ((kindNow === 'plane' || kindNow === 'planes') && !flatFace(base, i)) || pointing || (kindNow === 'line' && !base.faces[i]?.axis) || (kindNow === 'places' && base.faces[i]?.surface !== 'cylinder'));
      const edgeOff = (i: number) => !!base && (pointing || (kindNow === 'line' && !['line', 'circle', 'ellipse'].includes(base.edges[i]?.curve)));
      if (hit?.kind === 'face' && !faces.has(hit.id) && !faceOff(hit.id)) faces.set(hit.id, 1);
      if (hit?.kind === 'edge' && !edges.has(hit.id) && !edgeOff(hit.id)) edges.set(hit.id, 1);
      const parts = d === m ? m?.parts ?? [] : [];
      const hidden = [...hiddenParts()].filter((i) => parts[i]);
      // A dialog picks on the model before its feature, whose parts are told by name, as the feature can add or join some.
      if (base && hiddenParts().size) {
        const names = new Set([...hiddenParts()].map((i) => m?.parts[i]?.name));
        for (const p of base.mesh.parts) if (names.has(p.name)) { for (const f of p.faces) faces.set(f, 4); for (const e of p.edges) edges.set(e, 4); }
      }
      renderer.setStates(faces, edges, hidden.flatMap((i) => parts[i].faces), hidden.flatMap((i) => parts[i].edges));
    });


    // What was pointed at in one dialog is nothing to the next, or to the model that has changed since.
    createEffect(on(activeDef, () => setHoverRef(null), { defer: true }));

    /** Where planes and sketches would be with the values being tried, while there's something to show of them. */
    const placed = createMemo(() => (previewOpen() ? tried()?.scene?.placed ?? null : null));
    /** The sketches on show as pieces of line, where they are or where they'd be with the values being tried. */
    const sketchSegments = (other?: Placed) => {
      // Solved together with the areas, which is what says they've moved.
      sketchRegions();
      const seg: number[] = [];
      const editing = session()?.featureId;
      for (const f of visibleSketches(alsoShown(), regionsTakeFaces())) {
        if (f.id === editing) continue;
        const then = other?.sketches.find((x) => x.id === f.id), at = other?.planes.find((x) => x.id === f.id);
        const plane = at ? frameOfInfo(at) : other ? null : sketchPlane(f);
        // One that couldn't be placed with those values isn't anywhere.
        if (!plane) continue;
        const helpers = sketchLinksOf(f.id).helpers;
        for (const e of (then?.entities ?? entitiesOf(f)).map((x) => drawn(x))) {
          if (String(e.id) in helpers || e.type === 'none') continue;
          const pts = polyline(e);
          for (let i = 0; i + 1 < pts.length; i++) {
            if (!e.construction) {
              seg.push(...toWorld(plane, pts[i]), ...toWorld(plane, pts[i + 1]));
              continue;
            }
            // Dotted, as in the sketch. The line shader draws solid lines, so the dots are short pieces of line.
            const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
            const dash = renderer.camera.worldPerPixel * 4, gap = renderer.camera.worldPerPixel * 3;
            for (let t = 0; t < len; t += dash + gap) {
              const at = (d: number): V2 => [pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * d) / len, pts[i][1] + ((pts[i + 1][1] - pts[i][1]) * d) / len];
              seg.push(...toWorld(plane, at(t)), ...toWorld(plane, at(Math.min(len, t + dash))));
            }
          }
        }
        // A text's letters, which are curves of the sketch the kernel sets in its font.
        for (const pts of then ? then.texts ?? [] : sketchTexts(f.id)) for (let i = 0; i + 1 < pts.length; i++) seg.push(...toWorld(plane, pts[i]), ...toWorld(plane, pts[i + 1]));
      }
      return new Float32Array(seg);
    };
    createEffect(() => {
      const over = hoverPlane(), used = lit()?.features ?? [];
      const chosen = selectedGeometry();
      // While a plane is wanted, every plane shows, hidden or not.
      const picking = mode() === 'pick-plane' || pickTakesPlanes();
      const m = mesh();
      // Going back to an earlier step leaves the planes as they were, like the rest of the view.
      // And so does trying out regions, which would otherwise resize them with every click.
      if (doc.rollback === null && !takesRegions()) planeSize = m && m.indices.length ? Math.max(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]) * 0.8 : 50;
      const size = planeSize;
      const key = planeKey();
      const picked = new Set<number>();
      if (key) for (const r of [values[key]].flat()) { const q = quadOfRef(r); if (q !== null) picked.add(q); }
      type Quad = { id: number; name: string; plane: Plane; half: number; pickable: boolean; lit: boolean };
      const quadsOf = (planes: PlaneInfo[]) => {
        const quads: Quad[] = [];
        if (inAssembly()) return quads;
        for (const p of PLANES) if (picking || over === p.id || !outOfSight(p.id)) quads.push({ id: p.id, name: p.name, plane: p.plane, half: size, pickable: true, lit: over === p.id || chosen === p.id || picked.has(p.id) });
        const making = activeDef()?.id === 'plane' ? dialogFeature() : null;
        const off = new Set(hiddenPlanes());
        const center = m && m.indices.length ? scale(add(m.min, m.max), 0.5) : null;
        for (const info of planes) {
          const frame = info.type === 'plane' && info.id !== undefined ? frameOfInfo(info) : null;
          if (!frame || info.id === undefined) continue;
          const id = FEATURE_QUAD + info.id;
          const f = doc.features.find((x) => x.id === info.id);
          if (!f || f.suppressed || (off.has(info.id) && !picking && over !== id && !used.includes(info.id) && info.id !== making)) continue;
          // Its own display size if it has one, and otherwise a size that goes with the model's.
          const own = Number(f.app?.size);
          quads.push({ id, name: f.name, plane: { ...frame, origin: planeCenter(f, frame, center) }, half: own > 0 ? own / 2 : size * 0.6, pickable: quadPickable(id) || !activeDef(), lit: over === id || used.includes(info.id) || selectedFeatures().includes(info.id) || picked.has(id) || info.id === making });
        }
        return quads;
      };
      const quads = quadsOf(doc.planes), other = placed(), others = other && quadsOf(other.planes);
      const drawnAs = (q: Quad) => ({ id: q.id, origin: q.plane.origin, u: q.plane.x, v: q.plane.y, half: q.half, lit: q.lit, pickable: q.pickable });
      renderer.setPlanes(quads.map(drawnAs));
      renderer.setOtherPlaced(others && others.map(drawnAs), other && sketchSegments(other));
      labels = (others ?? quads).map((q) => ({ name: q.name, plane: q.plane, half: q.half, anyCorner: q.id >= FEATURE_QUAD }));
      renderer.pickMask = activeDef() ? renderer.pickMask : { faces: true, edges: !picking, planes: quads.length > 0, regions: !picking };
      renderer.invalidate();
    });

    // A sketch's curve is let go as soon as something else is selected, wherever that happens.
    createEffect(on([selection, selectedRegions, selectedFeatures, selectedParts, selectedGeometry], () => { if (selection().faces.length || selection().edges.length || selection().points?.length || selectedRegions() || selectedFeatures().length || selectedParts().length || selectedGeometry() !== null) setSelectedCurve(null); }, { defer: true }));

    // The points and sketch lines a box has picked, and the one under the pointer, drawn over the view.
    createEffect(() => {
      const kind = pickKind();
      const key = pickKey();
      const hover = hoverRef();
      doc.planes;
      if (activeDef() && key && (kind === 'path' || kind === 'sections')) {
        // A sketch picked as a path is drawn whole, as the curves it gives, and so is a loft's profile of open curves.
        const list = [values[key]].flat().filter((x: any) => x && typeof x.sketch === 'number' && (kind === 'path' || openSketch(x.sketch)));
        const segs = list.flatMap((x: any) => {
          const f = doc.features.find((y) => y.id === x.sketch);
          return f ? sketchCurveSegments(f, x.curves).map((g) => [g.a, g.b] as [V3, V3]) : [];
        });
        marks = { points: [], numbered: false, lines: segs, hoverPoint: null, hoverLine: null, hoverLines: hover?.lines ?? [] };
      } else if (!activeDef() || cornerStartsPlane()) {
        // The points selected, numbered once there are more, as a plane through them goes by their order.
        const points = activeDef() ? [] : (selection().points ?? []).map((p) => p.at);
        const curve = activeDef() ? null : selectedCurve();
        const lines = curve ? curvesShown().find((s) => s.id === curve.sketch)?.segs.filter((g) => g.entity === curve.entity).map((g) => [g.a, g.b] as [V3, V3]) ?? [] : [];
        marks = points.length || lines.length || hover ? { points, numbered: points.length > 1, lines, hoverPoint: hover?.point ?? null, hoverLine: null, hoverLines: hover?.lines ?? [] } : null;
      } else if (!key || !(kind === 'point' || kind === 'points' || kind === 'line')) marks = null;
      else {
        const list = [values[key]].flat().filter((x) => x !== null && x !== undefined);
        marks = {
          points: kind === 'line' ? [] : list.map((x) => pointWhere(x, pickBase()?.faces, pickBase()?.edges)).filter((p): p is V3 => !!p),
          numbered: kind === 'points',
          lines: kind === 'line' ? list.map(lineWhere).filter((l): l is [V3, V3] => !!l) : [],
          hoverPoint: hover?.point ?? null,
          hoverLine: hover?.line ?? null,
        };
      }
      renderer.invalidate();
    });

    // A blind extrude's arrow, from where the depth starts to where it ends, and a revolve's arc.
    createEffect(() => {
      arrow = null;
      turn = null;
      const def = activeDef();
      if (def?.id === 'extrude' && (values.end ?? 'blind') === 'blind' && !values.secondOn) {
        const depth = Number(numberOr(String(values.length ?? '')));
        const offset = values.offsetOn ? Number(numberOr(String(values.offset ?? ''))) : 0;
        let from: V3 | null = null;
        let normal: V3 | null = null;
        const picks = regionPicksShown();
        const sketchId = picks[0]?.sketch ?? (typeof values.sketch === 'number' ? values.sketch : null);
        const f = sketchId !== null ? doc.features.find((x) => x.id === sketchId) : null;
        if (f) {
          const all = sketchRegions().get(f.id) ?? [];
          const ids = picks.length ? picks.filter((p) => p.sketch === f.id).map((p) => p.id) : wholeSketch(all);
          const mid = regionsMiddle(all.filter((r) => ids.includes(r.id)));
          if (mid) {
            const plane = sketchPlane(f);
            from = toWorld(plane, mid);
            normal = plane.z;
          }
        } else if ((values.faces ?? []).length) {
          const face = pickBase()?.faces.find((x) => x.name === values.faces[0] || x.key === values.faces[0]);
          if (face) {
            from = face.center;
            normal = face.normal;
          }
        }
        if (from && normal && Number.isFinite(depth) && Number.isFinite(offset) && depth > 0) {
          const dir = scale(normalize(normal), values.flip && !values.symmetric ? -1 : 1);
          arrow = { from: add(from, scale(dir, offset)), dir, depth, symmetric: !!values.symmetric, hot: false, key: 'length' };
        }
      }
      // A revolve's arc, from the middle of what it turns, round its axis.
      if (def?.id === 'revolve') {
        const degrees = Number(numberOr(String(values.degrees ?? '')));
        const picks = regionPicksShown();
        const sketchId = picks[0]?.sketch ?? (typeof values.sketch === 'number' ? values.sketch : null);
        const f = sketchId !== null ? doc.features.find((x) => x.id === sketchId) : null;
        const all = f ? sketchRegions().get(f.id) ?? [] : [];
        const ids = picks.length ? picks.filter((p) => p.sketch === f?.id).map((p) => p.id) : wholeSketch(all);
        const mid = f ? regionsMiddle(all.filter((r) => ids.includes(r.id))) : null;
        const ax = f ? axisLine(f.id, values.axis, values.customAxis) : null;
        if (f && mid && ax !== null && Number.isFinite(degrees) && degrees > 0) {
          const plane = sketchPlane(f);
          const a = ax;
          const at = a ? toWorld(plane, a.point) : plane.origin;
          const dir = a ? normalize(sub(toWorld(plane, [a.point[0] + a.direction[0], a.point[1] + a.direction[1]]), at)) : normalize(plane.z);
          const c = toWorld(plane, mid);
          const foot = add(at, scale(dir, dot(sub(c, at), dir)));
          const u = sub(c, foot);
          if (Math.hypot(u[0], u[1], u[2]) > 1e-6) turn = { foot, u, v: cross(dir, u), degrees, hot: false };
        }
      }
      // An offset plane's distance, from the plane it's offset from.
      if (def?.id === 'plane' && values.planeType === 'offset') {
        const distance = Number(numberOr(String(values.distance ?? '')));
        const id = dialogFeature();
        const p = id !== null ? doc.planes.find((x) => x.id === id) : null;
        if (p?.origin && p.normal && Number.isFinite(distance)) {
          const dir = scale(normalize(p.normal), values.flip ? -1 : 1);
          arrow = { from: sub(p.origin, scale(dir, distance)), dir, depth: distance, symmetric: false, hot: false, key: 'distance', signed: true };
        }
      }
      // A thicken's thickness, out of the first face.
      if (def?.id === 'thicken' && (values.faces ?? []).length) {
        const t = Number(numberOr(String(values.thickness ?? '')));
        const face = pickBase()?.faces.find((x) => x.name === values.faces[0] || x.key === values.faces[0]);
        if (face && Number.isFinite(t)) arrow = { from: face.center, dir: normalize(face.normal), depth: t, symmetric: false, hot: false, key: 'thickness', signed: true };
      }
      renderer.invalidate();
    });

    createEffect(() => {
      measureLine();
      errorPlace();
      renderer.invalidate();
    });

    // The marks of a mate's dialog and of a part that's being put down go when those close, also where no part moved.
    createEffect(on([mateDraft, extraDraft, placing, selectedMate, offsetAt], () => { clearSpots(); renderer.invalidate(); }));
    createEffect(() => renderer.setMarks(printMarks()));
    createEffect(() => renderer.setThickness(thickness()));

    createEffect(() => {
      renderer.displayMode = displayMode();
      renderer.invalidate();
    });
    createEffect(() => {
      renderer.shades = dark() ? DARK : LIGHT;
      renderer.invalidate();
    });

    // Finer meshes for what's close by, once the model or what's open over it has changed.
    createEffect(() => {
      mesh();
      activeDef();
      previewOpen();
      hiddenParts();
      refiner.look();
    });

    // While picking regions, an added feature's preview is glass over the model before it, so the sketch stays in sight.
    // A cut stays solid, because the hole is what you need to see, and Final shows the finished model as it is.
    createEffect(() => {
      renderer.ghostPreview = takesRegions() && !showingFinal() && values.body !== 'surface' && (values.mode === 'add' || values.mode === 'new_body');
      renderer.invalidate();
    });

    // Clicks go to whichever box in the dialog has the blue edge, so the view only offers what that box takes.
    createEffect(() => {
      activeDef();
      const kind = pickKind();
      applyPickMask();
      // What the pointer was over meant something to the box before, and may mean nothing now.
      if (kind !== 'axis') {
        setHoverLine(null);
        setHoverText('');
      }
    });

    createEffect(() => {
      const base = previewBase();
      renderer.setPreviewBase(base);
      const hidden = [...hiddenParts()];
      if (base) renderer.setPreviewBaseHidden(hidden.flatMap((i) => base.parts[i]?.faces ?? []), hidden.flatMap((i) => base.parts[i]?.edges ?? []));
    });

    // After the meshes are made, so a new one gets its colors.
    // Each part in its own color, if it has one, on the model and on the model under a see-through preview.
    createEffect(() => {
      const looks = partLooks();
      const trying = lookPreview();
      const hexOf = (p: MeshData['parts'][number], tints: Map<string, string> | null) => (trying?.body === p.name ? trying.color : p.color ?? looks[p.name]?.color) ?? p.tint ?? tints?.get(p.name);
      // What's going to be joined to a part looks like it already.
      const lent = inAssembly() ? null : lentColor(), of = previewBase() ?? mesh(), from = lent && of?.parts.find((p) => p.name === lent.from);
      const own = from ? { feature: lent!.feature, hex: hexOf(from, tintsOf(of!.parts)) } : null;
      const colorsOf = (md: MeshData | null) => {
        const out = new Map<number, [number, number, number]>(), tints = inAssembly() ? null : tintsOf(md?.parts ?? []);
        for (const p of md?.parts ?? []) {
          const hex = own && bodyOf(p.name, own.feature) ? own.hex : hexOf(p, tints);
          const rgb = hex && hex !== ALLOY ? hexColor(hex) : null;
          if (rgb) for (const f of p.faces) out.set(f, rgb);
        }
        return out;
      };
      // Whatever remakes either mesh on the GPU wipes its colors, so this follows all of it.
      hiddenParts();
      renderer.setFaceColors(colorsOf(onShow()), colorsOf(previewBase()));
    });


    // Sketches in one plane cut each other's areas, those that are on show.
    const cutters = createMemo(() => (mode() === 'part' && !inAssembly() ? visibleSketches(alsoShown(), regionsTakeFaces()).map((f) => f.id as number).join() : null));
    createEffect(() => { sketchesCut(); const ids = cutters(); if (ids !== null) setCutters(ids ? ids.split(',').map(Number) : []); });

    // The closed areas of those sketches, shaded and pickable. A dialog can only use what comes before it.
    createEffect(() => {
      mesh();
      selectedFeature();
      sketchesHidden();
      const limit = takesRegions() ? pickLimit() : Infinity;
      const editing = session()?.featureId;
      const list: ShownRegion[] = [];
      const taking = takesRegions(), chosen = selectedRegions();
      const picked = taking ? regionPicksShown() : (chosen?.ids ?? []).map((id) => ({ sketch: chosen!.sketch, id }));
      const positions: number[] = [];
      const ids: number[] = [];
      for (const f of visibleSketches(alsoShown(), regionsTakeFaces())) {
        if (f.id === editing || doc.features.findIndex((x) => x.id === f.id) >= limit) continue;
        const plane = sketchPlane(f);
        for (const region of clickable(sketchRegions().get(f.id) ?? [], picked.filter((p) => p.sketch === f.id).map((p) => p.id))) {
          // The face around what's drawn in its middle is the face to a click, unless a dialog takes areas.
          if (region.aroundAll && !taking) continue;
          for (const i of region.triangles) {
            positions.push(...toWorld(plane, region.points[i]));
            ids.push(list.length);
          }
          list.push({ sketch: f.id, sketchName: f.name, plane, region });
        }
      }
      renderer.setRegions(new Float32Array(positions), new Uint32Array(ids));
      setShownRegions(list);
    });

    createEffect(() => {
      const list = shownRegions();
      const hit = hoverHit();
      const picks: RegionPick[] = takesRegions() ? regionPicksShown() : (() => { const s = selectedRegions(); return s ? s.ids.map((id) => ({ sketch: s.sketch, id })) : []; })();
      const states = new Map<number, number>();
      list.forEach((r, i) => {
        if (picks.some((p) => p.sketch === r.sketch && p.id === r.region.id)) states.set(i, 2);
      });
      if (hit?.kind === 'region' && !states.has(hit.id)) states.set(hit.id, 1);
      renderer.setRegionStates(states);
    });

    // Sketches not being edited, as lines in the part.
    createEffect(() => {
      mesh();
      selectedFeature();
      sketchesHidden();
      renderer.setSketchLines(sketchSegments());
    });

    // The pictures behind the sketches on show, and behind the one being drawn in.
    createEffect(() => {
      const s = session(), out: Parameters<typeof renderer.setPictures>[0] = [];
      const put = (plane: Plane, list: SketchPicture[]) => { for (const p of list) if (!p.hidden) out.push({ hash: p.picture_sha256, corners: cornersOf(p).map((c) => toWorld(plane, c)), opacity: p.opacity }); };
      if (!inAssembly() && !inDrawing()) for (const f of visibleSketches(alsoShown(), regionsTakeFaces())) if (f.id !== s?.featureId) {
        const { pictures } = sketchLinksOf(f.id);
        if (pictures.length) put(sketchPlane(f), pictures);
      }
      if (s) put(s.plane, s.pictures.list());
      renderer.setPictures(out);
    });

    // A revolve's axis, drawn long and on top, and the sketch line under the pointer while the axis box takes clicks.
    createEffect(() => {
      const seg: number[] = [];
      const ids: number[] = [];
      const states = new Map<number, number>();
      const sketchId = values.sketch;
      const f = activeDef()?.id === 'revolve' && typeof sketchId === 'number' ? doc.features.find((x) => x.id === sketchId) : null;
      if (f) {
        sketchRegions();
        const plane = sketchPlane(f);
        const m = mesh();
        const reach = m && m.indices.length ? Math.hypot(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]) : 100;
        const draw = (axis: ReturnType<typeof axisLine>, state: number) => {
          if (!axis) return;
          const len = Math.hypot(axis.direction[0], axis.direction[1]) || 1;
          const at = (t: number): V2 => [axis.point[0] + (axis.direction[0] / len) * t, axis.point[1] + (axis.direction[1] / len) * t];
          states.set(ids.length, state);
          ids.push(ids.length);
          seg.push(...toWorld(plane, at(-reach)), ...toWorld(plane, at(reach)));
        };
        const hover = pickKind() === 'axis' ? hoverLine() : null;
        // The sketch's own axes can be clicked too, so they show while the box takes clicks.
        if (pickKind() === 'axis') for (const own of ['x_axis', 'y_axis']) if (values.axis !== own) draw(axisLine(sketchId, own), hover === own ? 1 : 0);
        draw(axisLine(sketchId, values.axis, values.customAxis), 2);
        const line = hover ? sketchLines(sketchId).find((l) => `line:${l.id}` === hover) : null;
        if (line && values.axis !== hover) {
          states.set(ids.length, 1);
          ids.push(ids.length);
          seg.push(...toWorld(plane, line.start), ...toWorld(plane, line.end));
        }
      }
      renderer.setAxisLines(new Float32Array(seg), new Uint32Array(ids), states);
    });

    // Whatever the pointer rested on stops mattering once a sketch opens.
    createEffect(() => {
      if (session()) onLeave();
    });

    createEffect(() => {
      const e = session()?.editing[0]();
      if (e) queueMicrotask(() => { dimInput?.focus(); dimInput?.select(); });
    });
  });

  let drag: { button: number; x: number; y: number; px: number; py: number; moved: boolean; sketch: boolean; shift: boolean; ctrl: boolean; alt: boolean; pivot: V3; assembly?: boolean; arrow?: Arrow; grab?: number; turn?: Turn } | null = null;

  /** Whether the pointer is on the revolve arc's head. */
  const onTurn = (x: number, y: number) => {
    if (!turn) return false;
    const [ex, ey] = renderer.camera.project(turnAt(turn, turn.degrees));
    return Math.hypot(x - ex, y - ey) < 13;
  };
  /** The angle the arc's head would give, dragged to here: the nearest point round the circle, in whole degrees. */
  const turnDegrees = (t: Turn, x: number, y: number, coarse: boolean) => {
    let best = t.degrees, bestD = Infinity;
    for (let deg = 0.5; deg <= 360; deg += 0.5) {
      const [sx, sy] = renderer.camera.project(turnAt(t, deg));
      const dd = Math.hypot(sx - x, sy - y);
      if (dd < bestD) { bestD = dd; best = deg; }
    }
    const step = coarse ? 15 : 1;
    return Math.min(360, Math.max(step, Math.round(best / step) * step));
  };

  /** Whether the pointer is on the extrude arrow's head. */
  const onArrow = (x: number, y: number) => {
    if (!arrow) return false;
    const [tx, ty] = renderer.camera.project(arrowTip(arrow));
    const [fx, fy] = renderer.camera.project(arrow.from);
    const len = Math.hypot(tx - fx, ty - fy);
    // Seen end on, it can't be dragged, and it mustn't cover what's under it.
    if (len < 16) return false;
    const hx = tx + ((tx - fx) / len) * 6, hy = ty + ((ty - fy) / len) * 6;
    return Math.hypot(x - hx, y - hy) < 12;
  };
  /** The depth the arrow's head would give, dragged to here: along its line, in steps that suit the zoom. */
  const arrowDepth = (a: Arrow, x: number, y: number) => {
    const [ax, ay] = renderer.camera.project(a.from);
    const [bx, by] = renderer.camera.project(add(a.from, a.dir));
    const dx = bx - ax, dy = by - ay;
    const dd = dx * dx + dy * dy;
    // Seen end on, the arrow can't be dragged along.
    if (dd < 0.04) return null;
    const t = ((x - ax) * dx + (y - ay) * dy) / dd;
    return a.symmetric ? 2 * t : t;
  };
  const roundDepth = (raw: number, signed = false) => {
    const step = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100].find((k) => k >= renderer.camera.worldPerPixel * 3) ?? 100;
    const r = Math.round(raw / step) * step;
    return signed ? r : Math.max(step, r);
  };
  let hoverToken = 0;
  let hoverQueued: [number, number] | null = null;

  const rel = (e: PointerEvent | MouseEvent) => {
    const b = host.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top] as [number, number];
  };

  /**
   * What a revolve would turn around under the pointer: a line of its sketch, else any other line or edge, else one of the
   * sketch's own axes, which run through everything, and last the middle of a round face.
   */
  const axisSpotAt = (x: number, y: number): { choice: string } | NonNullable<ReturnType<typeof lineSpotAt>> | null => {
    const line = lineAt(x, y);
    if (line !== null) return { choice: `line:${line}` };
    const other = lineSpotAt(x, y);
    if (other && other.hit?.kind !== 'face') return other;
    const f = typeof values.sketch === 'number' ? doc.features.find((g) => g.id === values.sketch) : null;
    if (f) {
      const plane = sketchPlane(f), [ox, oy] = renderer.camera.project(toWorld(plane, [0, 0]));
      for (const [choice, d] of [['y_axis', [0, 1]], ['x_axis', [1, 0]]] as [string, V2][]) {
        const [px, py] = renderer.camera.project(toWorld(plane, d)), len = Math.hypot(px - ox, py - oy);
        if (len > 1e-6 && Math.abs((x - ox) * (py - oy) - (y - oy) * (px - ox)) / len < 7) return { choice };
      }
    }
    return other;
  };

  /** The line of the revolve's sketch nearest a point on screen, within a few pixels. */
  const lineAt = (x: number, y: number): number | null => {
    const sketchId = values.sketch;
    const f = typeof sketchId === 'number' ? doc.features.find((g) => g.id === sketchId) : null;
    if (!f) return null;
    const plane = sketchPlane(f);
    let best: number | null = null;
    let bestD = 7;
    for (const l of sketchLines(sketchId)) {
      const [ax, ay] = renderer.camera.project(toWorld(plane, l.start));
      const [bx, by] = renderer.camera.project(toWorld(plane, l.end));
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
      if (d < bestD) {
        bestD = d;
        best = l.id;
      }
    }
    return best;
  };

  /** After a change to the model, points selected are where their corners are now, and those that have gone are let go. */
  const followPoints = () => {
    if (!selection().points?.length) return;
    void edgeList().then((edges) => {
      const cur = selection();
      if (!cur.points?.length) return;
      const names = (faces: string[]) => [...faces].sort().join('|');
      setSelection({
        ...cur,
        points: cur.points.flatMap((p) => {
          const ref = p.ref as any;
          if (!Array.isArray(ref?.faces)) { const at = pointWhere(ref); return at ? [{ ref, at }] : []; }
          const same = corners(edges).filter((c) => names(c.faces) === names(ref.faces)).map((c) => ({ c, gap: Math.hypot(c.at[0] - p.at[0], c.at[1] - p.at[1], c.at[2] - p.at[2]) })).sort((a, b) => a.gap - b.gap)[0];
          return same ? [{ ref: same.c.ref, at: same.c.at }] : [];
        }),
      });
    }).catch(() => {});
  };

  /** The sketches on show before the feature in the dialog, whose points and lines it can use. */
  const sketchesToPick = () => {
    const limit = pickLimit();
    return visibleSketches(alsoShown(), regionsTakeFaces()).filter((f) => doc.features.findIndex((x) => x.id === f.id) < limit);
  };
  const screenGap = (x: number, y: number, at: V3) => {
    const [sx, sy] = renderer.camera.project(at);
    return Math.hypot(sx - x, sy - y);
  };
  /** What's under the pointer, or right beside it where there's nothing: a corner on a part's outline is as near from outside. */
  const pickBeside = (x: number, y: number): PickHit | null => {
    const hit = renderer.pick(x, y);
    if (hit?.kind === 'face' || hit?.kind === 'edge') return hit;
    for (const [dx, dy] of [[0, -5], [5, 0], [0, 5], [-5, 0], [4, -4], [4, 4], [-4, 4], [-4, -4]]) {
      const beside = renderer.pick(x + dx, y + dy);
      if (beside?.kind === 'face' || beside?.kind === 'edge') return beside;
    }
    return hit;
  };
  const samePoint = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6;

  /**
   * The point a box taking points would pick under the pointer: the origin, a point of a sketch on show, or a corner of
   * the face or edge under the pointer, whichever is nearest on screen and close enough.
   */
  const pointSpotAt = (x: number, y: number): PointSpot | null => {
    const base = pickBase();
    const sketchOnly = !!pickField()?.sketchOnly;
    const spots: PointSpot[] = [...(sketchOnly ? [] : [{ ref: 'origin', at: [0, 0, 0] as V3 }]), ...sketchPointSpots(sketchesToPick())];
    const hit = sketchOnly ? null : pickBeside(x, y);
    if (base && hit?.kind === 'edge') {
      const e = base.edges[hit.id];
      if (e) spots.push(...corners(base.edges).filter((c) => samePoint(c.at, e.start) || samePoint(c.at, e.end)));
    } else if (base && hit?.kind === 'face') {
      const f = base.faces[hit.id];
      if (f) spots.push(...corners(base.edges).filter((c) => c.faces.includes(f.name) || c.faces.includes(f.key)));
    }
    let best: PointSpot | null = null;
    let bestGap = 12;
    for (const spot of spots) {
      const gap = screenGap(x, y, spot.at);
      if (gap < bestGap) {
        bestGap = gap;
        best = spot;
      }
    }
    if (best || !sketchOnly || !base) return best;
    // A hole can go in at the middle of what's round, wherever on it is clicked.
    const on = pickBeside(x, y), middle = on && centerSpot(on, base.faces, base.edges, (i) => surfaceRef(base, i), view.renderer!.camera.back());
    if (middle || !on) return middle;
    // On a flat face it goes in right where it's clicked, and a click on one that's there takes it out. Beside a sketch's points it can't be.
    const list = (values[pickKey()!] ?? []) as any[];
    if (list.some((p) => p.sketch !== undefined)) return null;
    for (const p of list) {
      const at = Array.isArray(p.at) ? pointWhere(p, base.faces) : null;
      if (at && screenGap(x, y, at) < 8) return { ref: JSON.parse(JSON.stringify(p)), at };
    }
    const renderer = view.renderer!, plane = on.kind === 'face' && flatFace(base, on.id) ? surfaceRef(base, on.id) : null, p = plane && surfaceHit(base.mesh, renderer, x, y)?.point;
    return p ? faceSpot(base.faces[on.id], plane, p) : null;
  };

  /**
   * The corner, or point of a sketch on show, that a click would select: close under the pointer, and on the face or edge
   * that's in front there. Small faces and short edges keep most of themselves, so they can still be clicked.
   */
  let shiftHeld = false;
  const cornerAt = (hit: PickHit | null, x: number, y: number): PointSpot | null => {
    // The middle of a circle is where one clicks to take what's in it. Its centre is meant with Shift, or after another point.
    const inRegion = hit?.kind === 'region' && !shiftHeld && !selection().points?.length;
    if (activeDef() ? !cornerStartsPlane() : mode() !== 'part' || inAssembly() || previewOpen()) return null;
    if (hit?.kind !== 'face' && hit?.kind !== 'edge') hit = pickBeside(x, y);
    const lists = pickBase() ?? listsNow();
    const spots: PointSpot[] = [];
    // The corners around those are told apart from them, but aren't what's clicked.
    let around: PointSpot[] = [];
    if (lists && hit?.kind === 'edge') {
      const e = lists.edges[hit.id];
      if (e) spots.push(...corners(lists.edges).filter((c) => samePoint(c.at, e.start) || samePoint(c.at, e.end)));
      const faces = new Set(spots.flatMap((c) => (c.ref as { faces: string[] }).faces));
      around = corners(lists.edges).filter((c) => (c.ref as unknown as { faces: string[] }).faces.some((f) => faces.has(f)));
    } else if (lists && hit?.kind === 'face') {
      const f = lists.faces[hit.id];
      if (f) spots.push(...corners(lists.edges).filter((c) => c.faces.includes(f.name) || c.faces.includes(f.key)));
    }
    spots.push(...sketchPointSpots(activeDef() ? sketchesToPick() : visibleSketches(alsoShown(), regionsTakeFaces())).filter((p) => !inRegion || !/^\d+(\.center)?$/.test((p.ref as { point: string }).point)));
    const near = spots.map((spot) => ({ spot, gap: screenGap(x, y, spot.at) })).sort((a, b) => a.gap - b.gap);
    const best = near[0];
    if (!best || best.gap > 8) return null;
    const [bx, by] = renderer.camera.project(best.spot.at);
    for (const { at } of [...spots, ...around]) {
      const [ax, ay] = renderer.camera.project(at);
      if (Math.hypot(ax - bx, ay - by) > 0.5 && best.gap > screenGap(x, y, at) * 0.35) return null;
    }
    return best.spot;
  };

  /**
   * The line a box taking lines would pick under the pointer: a line of a sketch on show, a straight edge, or the axis of
   * a round edge or face.
   */
  const lineSpotAt = (x: number, y: number): { ref: unknown; line?: [V3, V3]; hit?: PickHit } | null => {
    let best: LineSpot | null = null;
    let bestGap = 7;
    for (const l of sketchLineSpots(sketchesToPick())) {
      const [ax, ay] = renderer.camera.project(l.a);
      const [bx, by] = renderer.camera.project(l.b);
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const gap = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
      if (gap < bestGap) {
        bestGap = gap;
        best = l;
      }
    }
    if (best) return { ref: best.ref, line: [best.a, best.b] };
    const base = pickBase();
    const hit = renderer.pick(x, y);
    if (!base || !hit) return null;
    if (hit.kind === 'edge') {
      const e = base.edges[hit.id];
      if (e?.curve === 'line') return { ref: e.select, hit };
      if (e && (e.curve === 'circle' || e.curve === 'ellipse')) return { ref: { axis_of: e.select }, hit };
    }
    if (hit.kind === 'face' && base.faces[hit.id]?.axis) return { ref: { axis_of: surfaceRef(base, hit.id) }, hit };
    return null;
  };

  /** A sketch curve under the pointer, for a sweep path, and all of its sketch's curves. */
  const pathSpotAt = (x: number, y: number): { sketch: number; entity: number; lines: [V3, V3][] } | null => {
    let best: { sketch: number; entity: number } | null = null;
    let bestGap = 7;
    const all = new Map<number, [V3, V3][]>();
    for (const f of sketchesToPick()) {
      const segs = sketchCurveSegments(f);
      all.set(f.id, segs.map((g) => [g.a, g.b]));
      for (const g of segs) {
        const [ax, ay] = renderer.camera.project(g.a);
        const [bx, by] = renderer.camera.project(g.b);
        const dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        const gap = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
        if (gap < bestGap) {
          bestGap = gap;
          best = { sketch: f.id, entity: g.entity };
        }
      }
    }
    return best && { ...(best as { sketch: number; entity: number }), lines: all.get((best as { sketch: number }).sketch)! };
  };

  /** The curves of the sketches on show, construction lines too, as drawn. */
  const curvesShown = createMemo(() => (activeDef() || mode() !== 'part' || inAssembly() ? [] : (sketchRegions(), visibleSketches(alsoShown(), regionsTakeFaces())).map((f) => ({ id: f.id as number, segs: sketchCurveSegments(f, entitiesOf(f).map((e) => e.id)) }))));
  /** A sketch's curve under the pointer with no dialog open. An edge of the part goes before it, and so does a face in front of it. */
  const curveAt = (hit: PickHit | null, x: number, y: number): { sketch: number; entity: number; lines: [V3, V3][] } | null => {
    if (hit?.kind === 'edge' || previewOpen()) return null;
    let best: { sketch: number; entity: number; at: V3 } | null = null, bestGap = 5;
    for (const { id, segs } of curvesShown()) {
      for (const g of segs) {
        const [ax, ay] = renderer.camera.project(g.a), [bx, by] = renderer.camera.project(g.b), dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        const gap = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
        if (gap < bestGap) {
          bestGap = gap;
          best = { sketch: id, entity: g.entity, at: g.a.map((v, i) => v + (g.b[i] - v) * t) as V3 };
        }
      }
    }
    if (!best) return null;
    const front = hit?.kind === 'face' ? surfaceHit(onShow(), renderer, x, y)?.point : null;
    if (front && dot(sub(front, best.at), renderer.camera.back()) > renderer.camera.worldPerPixel * 8) return null;
    const { sketch, entity } = best;
    return { sketch, entity, lines: curvesShown().find((s) => s.id === sketch)!.segs.filter((g) => g.entity === entity).map((g) => [g.a, g.b]) };
  };
  const curveWords = (c: { sketch: number; entity: number }) => { const w = pathWords({ sketch: c.sketch, curves: [c.entity] }); return `${w.name}${w.size ? `  ${w.size}` : ''}`; };
  const selectCurve = (c: { sketch: number; entity: number }) => { clearSelection(); setSelectedCurve({ sketch: c.sketch, entity: c.entity }); };

  /** A sketch with nothing closed in it, whose curves are what a surface or thin loft goes between. */
  const openSketch = (id: number) => !closesItself(sketchRegions().get(id));
  /** Says why an outline that looks closed can't be picked, where one is under the pointer: where it's open, and by how much. */
  const sayOpen = (x: number, y: number) => {
    for (const f of sketchesToPick()) {
      const plane = sketchPlane(f), at = renderer.camera.onPlane(x, y, plane.origin, plane.z);
      const open = at && openAround(entitiesOf(f), toLocal(plane, at));
      if (open) return toast(`${f.name} isn’t closed here. ${gapText(open.gaps)}. Open the sketch to see where.`);
    }
  };

  /** The open curves under the pointer, as a loft's profile. */
  const openProfileAt = (x: number, y: number) => {
    const spot = pathSpotAt(x, y);
    return spot && openSketch(spot.sketch) ? spot : null;
  };

  /** Where the pointer is on a round face, as a hole on it takes a place: along the axis, and degrees round it. */
  const placeAt = (hit: PickHit | null, x: number, y: number): { face: string; along: number; around: number } | null => {
    const base = pickBase();
    const f = hit?.kind === 'face' ? base?.faces[hit.id] : null;
    const at = base && f?.surface === 'cylinder' && f.axis?.zero ? surfaceHit(base.mesh, renderer, x, y)?.point : null;
    const face = at && base && hit ? surfaceRef(base, hit.id) : null;
    if (!at || !face || !f?.axis?.zero) return null;
    const { point, direction, zero } = f.axis;
    const off = sub(at, point);
    return { face, along: Math.round(dot(off, direction) * 10) / 10, around: Math.round((Math.atan2(dot(off, cross(direction, zero)), dot(off, zero)) * 180) / Math.PI) };
  };

  /** A plane or flat face under the pointer, as a box taking planes names it. */
  const planeRefAt = (hit: PickHit | null): unknown => {
    if (hit?.kind === 'plane') return refOfPlaneQuad(hit.id);
    const base = pickBase();
    return hit?.kind === 'face' && base && flatFace(base, hit.id) ? surfaceRef(base, hit.id) : null;
  };

  /** A drawn plane's name: Top, Front or Right, or the plane feature's. */
  const quadName = (quad: number) => (quad >= FEATURE_QUAD ? doc.features.find((f) => f.id === quad - FEATURE_QUAD)?.name ?? 'Plane' : `${PLANES[quad - 1]?.name ?? ''} plane`);

  const updateHover = () => {
    if (!hoverQueued) return;
    const [x, y] = hoverQueued;
    hoverQueued = null;
    if (pickKind() === 'axis') {
      const spot = axisSpotAt(x, y);
      const line = spot && 'choice' in spot ? spot.choice : null;
      setHoverLine(line);
      // Any other line will do too, if it's in the sketch's plane: an edge, another sketch's line or something round's axis.
      const other = spot && 'ref' in spot ? spot : null;
      setHoverRef(other?.line ? { line: other.line } : null);
      setHoverHit(other?.hit ?? null);
      setHoverText(line !== null || other ? 'Line: click to turn around it' : '');
      return;
    }
    const kind = pickKind();
    if (activeDef() && (kind === 'point' || kind === 'points')) {
      const spot = pointSpotAt(x, y);
      setHoverRef(spot ? { point: spot.at } : null);
      setHoverHit(null);
      setHoverPlane(null);
      const w = spot ? pointWords(spot.ref, pickBase()?.faces, pickBase()?.edges) : null;
      setHoverText(w ? `${w.name}${w.size ? `  ${w.size}` : ''}` : '');
      return;
    }
    if (activeDef() && kind === 'path') {
      const spot = pathSpotAt(x, y);
      const sketch = spot && doc.features.find((f) => f.id === spot.sketch);
      const curves = spot ? curvesClicked(spot.sketch, spot.entity) : [];
      const hit = spot ? null : renderer.pick(x, y);
      const edge = hit?.kind === 'edge' && !pickField()?.sketchOnly ? hit : null;
      setHoverRef(spot ? { lines: sketchCurveSegments(sketch, curves).map((g) => [g.a, g.b]) } : null);
      setHoverHit(edge);
      setHoverPlane(null);
      const base = pickBase();
      const w = spot ? pathWords({ sketch: spot.sketch, curves }) : edge && base ? pathWords(base.edges[edge.id]?.select, base.edges) : null;
      setHoverText(w ? `${w.name}${w.size ? `  ${w.size}` : ''}` : '');
      return;
    }
    if (activeDef() && kind === 'sections' && renderer.pick(x, y)?.kind !== 'region') {
      const spot = openProfileAt(x, y);
      setHoverRef(spot ? { lines: spot.lines } : null);
      setHoverHit(null);
      setHoverText(spot ? pathWords({ sketch: spot.sketch }).name : '');
      return;
    }
    if (activeDef() && kind === 'line') {
      const spot = lineSpotAt(x, y);
      setHoverRef(spot?.line ? { line: spot.line } : null);
      setHoverHit(spot?.hit ?? null);
      setHoverPlane(null);
      const w = spot ? lineWords(spot.ref, pickBase()?.faces, pickBase()?.edges) : null;
      setHoverText(w ? `${w.name}${w.size ? `  ${w.size}` : ''}` : '');
      return;
    }
    const hit = renderer.pick(x, y);
    // Corners come from the lists of faces and edges, which are fetched once for each model.
    if (hit && (hit.kind === 'face' || hit.kind === 'edge') && !activeDef() && !inAssembly() && mode() === 'part' && !listsNow()) {
      void Promise.all([faceList(), edgeList()]).then(() => {
        if (hoverQueued || hoverHit()?.kind !== hit.kind || hoverHit()?.id !== hit.id || !listsNow()) return;
        hoverQueued = [x, y];
        updateHover();
      });
    }
    const corner = cornerAt(hit, x, y);
    if (corner) {
      hoverToken++;
      setHoverRef({ point: corner.at });
      setHoverHit(null);
      setHoverPlane(null);
      const w = pointWords(corner.ref);
      setHoverText(`${w.name}${w.size ? `  ${w.size}` : ''}`);
      return;
    }
    const curve = curveAt(hit, x, y);
    if (curve) {
      hoverToken++;
      setHoverRef({ lines: curve.lines });
      setHoverHit(null);
      setHoverPlane(null);
      setHoverText(curveWords(curve));
      return;
    }
    if (hoverRef()) setHoverRef(null);
    if (inAssembly()) asmHover(hit, x, y);
    const old = hoverHit();
    if (old?.kind === hit?.kind && old?.id === hit?.id) return;
    setHoverHit(hit);
    setHoverPlane(hit?.kind === 'plane' ? hit.id : null);
    if (inAssembly()) return;
    const token = ++hoverToken;
    const base = pickBase();
    if (!hit) setHoverText('');
    else if (hit.kind === 'plane') setHoverText(quadName(hit.id));
    else if (hit.kind === 'region') setHoverText(describeRegion(shownRegions()[hit.id]));
    else if (hit.kind === 'face') {
      if (base) setHoverText(describeFace(base.faces[hit.id]));
      else void faceList().then((l) => token === hoverToken && setHoverText(describeFace(l[hit.id])));
    } else if (base) setHoverText(describeEdge(base.edges[hit.id]));
    else void edgeList().then((l) => token === hoverToken && setHoverText(describeEdge(l[hit.id])));
  };

  const click = async (x: number, y: number, shift: boolean) => {
    shiftHeld = shift;
    if (previewOpen()) return;
    const hit = renderer.pick(x, y);
    if (inAssembly()) return asmClick(hit, x, y, shift);
    // Waiting for a plane is the one time a click starts a sketch.
    if (mode() === 'pick-plane') {
      if (hit?.kind === 'plane') {
        setHoverPlane(null);
        setMode('part');
        sketchOnQuad(hit.id);
      } else if (hit?.kind === 'face') {
        const on = await sketchPlaneAt(hit.id, x, y);
        setMode('part');
        if (on) startSketch(on.plane, on.placement);
      }
      return;
    }
    if (pickKind() === 'axis') {
      const spot = axisSpotAt(x, y);
      if (spot) 'choice' in spot ? pickAxisLine(spot.choice) : pickAxisRef(spot.ref);
      return;
    }
    if (pickKind() === 'regions') {
      const r = hit?.kind === 'region' ? shownRegions()[hit.id] : null;
      const open = r || !takesOpenCurves() ? null : openProfileAt(x, y);
      if (r) toggleRegion(r.sketch, r.region.id);
      else if (open) pickWholeSketch(open.sketch);
      else {
        sayOpen(x, y);
        if (hit?.kind === 'face') togglePick(hit);
      }
      return;
    }
    if (pickKind() === 'sections') {
      const r = hit?.kind === 'region' ? shownRegions()[hit.id] : null;
      const open = r ? null : openProfileAt(x, y);
      if (r) toggleSection({ sketch: r.sketch, id: r.region.id });
      else if (open) toggleSection({ sketch: open.sketch });
      return;
    }
    if (pickKind() === 'places') {
      const place = placeAt(hit, x, y);
      if (place) pickPlace(place.face, { along: String(place.along), around: String(place.around) });
      return;
    }
    if (!activeDef()) await Promise.all([faceList(), edgeList()]);
    const corner = cornerAt(hit, x, y);
    if (corner && activeDef()) return startPlaneAt(corner.ref);
    if (corner) return selectPoint(corner, shift);
    const kind = pickKind();
    if (activeDef() && kind && REF_KINDS.has(kind)) {
      let ref: unknown = null;
      if (kind === 'point' || kind === 'points') {
        ref = pointSpotAt(x, y)?.ref ?? null;
        // A hole's points are often tried for on the part itself.
        if (!ref && pickField()?.sketchOnly && pickBeside(x, y)?.kind === 'face') toast(((values[pickKey()!] ?? []) as any[]).some((p) => p.sketch !== undefined) ? 'This hole’s points are in a sketch. Click others of that sketch, or add another Hole for this face.' : 'A hole can’t go in there by a click. Click a flat face, or something round for its centre.', 'info');
      }
      else if (kind === 'line') ref = lineSpotAt(x, y)?.ref ?? null;
      else if (kind === 'path') {
        const spot = pathSpotAt(x, y);
        if (spot) return togglePathCurve(spot.sketch, spot.entity);
        const base = pickBase();
        ref = hit?.kind === 'edge' && base && !pickField()?.sketchOnly ? base.edges[hit.id]?.select ?? null : null;
      }
      else if (kind === 'edge') {
        const base = pickBase();
        ref = hit?.kind === 'edge' && base ? base.edges[hit.id]?.select ?? null : null;
      } else ref = planeRefAt(hit);
      if (ref !== null && ref !== undefined && !pickRef(ref)) setHoverText('That’s all this box takes. Remove one to pick another.');
      return;
    }
    if (activeDef()) {
      const base = pickBase();
      if (!hit || !base) return;
      // For a corner, whichever end of the edge is nearer the pointer.
      let end: 'start' | 'end' = 'start';
      if (hit.kind === 'edge' && pickKind() === 'vertex') {
        const e = base.edges[hit.id];
        if (e) {
          const [ax, ay] = renderer.camera.project(e.start);
          const [bx, by] = renderer.camera.project(e.end);
          end = Math.hypot(x - ax, y - ay) <= Math.hypot(x - bx, y - by) ? 'start' : 'end';
        }
      }
      togglePick(hit, end);
      return;
    }
    // With Shift, what's selected is added to, which a sketch's curve can't be.
    const curve = shift ? null : curveAt(hit, x, y);
    if (curve) return selectCurve(curve);
    const cur = selection();
    if (!hit) {
      if (!shift) clearSelection();
      return;
    }
    if (hit.kind === 'plane') {
      clearSelection();
      if (hit.id >= FEATURE_QUAD) setSelectedFeature(hit.id - FEATURE_QUAD);
      else setSelectedGeometry(hit.id);
      return;
    }
    if (hit.kind === 'region') {
      const r = shownRegions()[hit.id];
      if (r) selectRegion(r, shift);
      return;
    }
    const list = hit.kind === 'face' ? 'faces' : 'edges';
    setSelectedGeometry(null);
    setSelectedFeature(null);
    setSelectedPart(null);
    setSelectedRegions(null);
    if (shift) {
      const has = cur[list].includes(hit.id);
      setSelection({ ...cur, [list]: has ? cur[list].filter((i) => i !== hit.id) : [...cur[list], hit.id] });
    } else {
      setSelection({ faces: list === 'faces' ? [hit.id] : [], edges: list === 'edges' ? [hit.id] : [] });
    }
  };

  /** Selects a point by itself, or with Shift adds it to what's selected, or drops it. */
  const selectPoint = (spot: PointSpot, adding: boolean) => {
    const cur = selection(), had = cur.points ?? [], same = (p: PointSpot) => canonical(p.ref) === canonical(spot.ref);
    clearSelection();
    setSelection(adding ? { ...cur, points: had.some(same) ? had.filter((p) => !same(p)) : [...had, spot] } : { faces: [], edges: [], points: [spot] });
  };

  /** Selects a region. Shift adds to or drops from the ones already selected, as long as they're in the same sketch. */
  const selectRegion = (r: ShownRegion, adding: boolean) => {
    const cur = selectedRegions();
    const ids = adding && cur?.sketch === r.sketch ? cur.ids : [];
    const next = ids.includes(r.region.id) ? ids.filter((id) => id !== r.region.id) : [...ids, r.region.id];
    clearSelection();
    setSelectedRegions(next.length ? { sketch: r.sketch, ids: next } : null);
  };

  /** A sketch plane on a face: the face itself if it's flat, or the plane touching it under the cursor if it's curved. */
  const sketchPlaneAt = async (face: number, x: number, y: number): Promise<{ plane: Plane; placement?: unknown } | null> => {
    const f = (await faceList())[face];
    if (f?.surface === 'plane') return onFace(f);
    const under = surfaceHit(onShow(), renderer, x, y);
    return under ? { plane: planeOnFace(under.point, under.normal) } : null;
  };

  /** Starts a sketch on a drawn plane. On a plane feature it's put on the plane itself, so it follows it. */
  const sketchOnQuad = (quad: number) => {
    if (quad < FEATURE_QUAD) return startSketch(PLANES[quad - 1].plane);
    const frame = planeFrame(quad - FEATURE_QUAD);
    if (frame) startSketch(frame, { on_plane: quad - FEATURE_QUAD });
  };

  /** "Edit Extrude 1", for the feature a face or edge was made by, as Onshape's menu offers it. */
  const madeByItems = (name: string | undefined): (MenuItem | null)[] => {
    const id = madeBy(name);
    const f = doc.features.find((x) => x.id === id);
    return f ? [{ label: `Edit ${f.name}`, run: () => editFeature(f.id) }, null] : [];
  };
  /** What can be done to the part something is on: its flat pattern if it's sheet metal, and hiding it or the rest. */
  const partItems = (i: number): (MenuItem | null)[] => {
    const m = mesh();
    const part = i >= 0 ? m?.parts[i] : undefined;
    if (!m || !part) return [null];
    const sheet = sheetParts().some((x) => x.body === part.name);
    return [
      null,
      ...(sheet ? [{ label: 'Show flat pattern', run: () => { setFlatBody(part.name); setFlatOpen(true); } }] : []),
      { label: 'Edit appearance…', run: () => { clearSelection(); setAppearanceFor(part.name); } },
      ...(part.sheet ? [] : [{ label: 'Material and mass…', run: () => { setSelection({ faces: [...part.faces], edges: [] }); setMassOpen(true); } }]),
      { label: 'Move or copy part', run: () => { setSelection({ faces: [...part.faces], edges: [] }); void startFeature('transform'); } },
      { label: 'Hide part', keys: keysOf('hide'), run: () => setHiddenParts(new Set([...hiddenParts(), i])) },
      { label: 'Hide other parts', keys: keysOf('hide.others'), disabled: m.parts.length < 2, run: () => setHiddenParts(new Set(m.parts.map((_, k) => k).filter((k) => k !== i))) },
      ...(hiddenParts().size ? [{ label: 'Show all parts', keys: keysOf('hide.none'), run: () => showAllParts() }] : []),
      { label: 'Delete part', danger: true, run: () => { clearSelection(); return deleteParts([part.name]); } },
      null,
    ];
  };

  const openContext = async (x: number, y: number, cx: number, cy: number) => {
    const m = mesh();
    const fit = { label: 'Fit to window', keys: keysOf('fit'), run: fitView };
    const iso = { label: 'Isometric view', keys: keysOf('view.iso'), run: () => setView('iso') };
    const s = session();
    if (s) {
      s.selectAt(x, y);
      const ofSpline = s.splineMenu(x, y);
      const chosen = s.selection[0](), drawnOnes = chosen.some((k) => /^\d+$/.test(k));
      const tool = (label: string, name: Parameters<typeof s.setTool>[0]) => ({ label, keys: name === 'select' ? 'Esc' : keysOf(`tool.${name}`), run: () => s.setTool(name) });
      setContext({
        x: cx,
        y: cy,
        items: [
          ...(chosen.length ? [
            // Only the constraints that what's selected can take.
            ...CONSTRAINTS.filter((c) => s.constraintsFor(c.type)).map((c) => ({ label: c.label, keys: keysOf(`constraint.${c.type}`), run: () => s.useConstraint(c.type) })),
            tool('Dimension', 'dimension'),
            null,
            ...ofSpline,
            ...(drawnOnes ? [{ label: 'Construction', keys: keysOf('sketch.construction'), run: () => s.toggleConstruction() }] : []),
            ...(s.hasPartPicked() ? [{ label: 'Use in this sketch', keys: keysOf('sketch.use'), run: () => s.useSelection() }] : []),
            ...(drawnOnes ? [{ label: 'Copy', keys: 'Ctrl C', run: () => { s.copySelection(); } }] : []),
            { label: 'Delete', keys: 'Delete', danger: true, run: () => s.deleteSelection() },
          ] : [
            ...(s.tool[0]() !== 'select' ? [tool('Select', 'select')] : []),
            tool('Line', 'line'),
            tool('Rectangle', 'rect'),
            tool('Circle', 'circle'),
            tool('Trim', 'trim'),
            tool('Dimension', 'dimension'),
          ]),
          null,
          { label: 'Normal to sketch plane', keys: keysOf('view.normal'), command: 'view.normal', run: looksAtSketch },
          fit,
          null,
          { label: 'Finish sketch', keys: keysOf('sketch.finish'), run: finishSketch },
          { label: 'Discard sketch', run: cancelSketch },
        ],
      });
      return;
    }
    if (activeDef()) return;
    if (previewOpen()) return setContext({ x: cx, y: cy, items: [fit, iso] });
    const hit = renderer.pick(x, y);
    if (inAssembly()) return setContext({ x: cx, y: cy, items: asmMenu(hit, fit, iso) });
    const curve = cornerAt(hit, x, y) ? null : curveAt(hit, x, y);
    if (curve) {
      selectCurve(curve);
      const f = doc.features.find((o) => o.id === curve.sketch);
      return setContext({
        x: cx,
        y: cy,
        items: [
          { label: `Edit ${f.name}`, run: () => editSketch(f.id) },
          { label: 'Extrude', keys: keysOf('extrude'), command: 'menu.extrude', run: () => startFeature('extrude') },
          { label: 'Revolve', run: () => startFeature('revolve') },
          null,
          { label: 'Normal to sketch plane', keys: keysOf('view.normal'), run: () => normalTo(sketchPlane(f)) },
          fit,
        ],
      });
    }
    if (hit?.kind === 'region') {
      const r = shownRegions()[hit.id];
      if (!r) return;
      // Right-clicking something already selected keeps the rest of the selection, as anywhere.
      if (selectedRegions()?.sketch !== r.sketch || !selectedRegions()?.ids.includes(r.region.id)) selectRegion(r, false);
      setContext({
        x: cx,
        y: cy,
        items: [
          { label: 'Extrude', keys: keysOf('extrude'), command: 'menu.extrude', run: () => startFeature('extrude') },
          { label: 'Revolve', run: () => startFeature('revolve') },
          { label: 'Edit sketch', run: () => editSketch(r.sketch) },
          null,
          { label: 'New sketch', keys: keysOf('sketch'), command: 'menu.sketch', run: () => startSketch(r.plane) },
          { label: 'Normal to sketch plane', keys: keysOf('view.normal'), run: () => normalTo(r.plane) },
          fit,
        ],
      });
    } else if (hit?.kind === 'plane' && hit.id >= FEATURE_QUAD) {
      const id = hit.id - FEATURE_QUAD;
      const frame = planeFrame(id);
      clearSelection();
      setSelectedFeature(id);
      setContext({
        x: cx,
        y: cy,
        items: [
          { label: 'New sketch', keys: keysOf('sketch'), command: 'menu.sketch', disabled: !frame, run: () => sketchOnQuad(hit.id) },
          { label: 'Normal to plane', keys: keysOf('view.normal'), disabled: !frame, run: () => normalTo(frame!) },
          { label: 'Edit plane', run: () => editFeature(id) },
          null,
          { label: 'Hide plane', run: () => setPlanesHidden([id], true) },
          fit,
        ],
      });
    } else if ((await Promise.all([faceList(), edgeList()]), cornerAt(hit, x, y))) {
      const corner = cornerAt(hit, x, y)!;
      if (!selection().points?.some((p) => canonical(p.ref) === canonical(corner.ref))) selectPoint(corner, false);
      const n = selection().points!.length;
      setContext({
        x: cx,
        y: cy,
        items: [
          { label: n === 3 ? 'Plane through these points' : n === 2 ? 'Plane midway between these' : 'Plane through this point', run: () => startFeature('plane') },
          null,
          fit,
        ],
      });
    } else if (hit?.kind === 'plane') {
      const p = PLANES[hit.id - 1];
      clearSelection();
      setSelectedGeometry(hit.id);
      setContext({
        x: cx,
        y: cy,
        items: [
          { label: 'New sketch', keys: keysOf('sketch'), command: 'menu.sketch', run: () => startSketch(p.plane) },
          { label: 'Normal to plane', keys: keysOf('view.normal'), run: () => normalTo(p.plane) },
          { label: 'Plane from this', run: () => startFeature('plane') },
          null,
          { label: 'Hide plane', run: () => toggleShown(p.id) },
          fit,
        ],
      });
    } else if (hit?.kind === 'face') {
      const on = await sketchPlaneAt(hit.id, x, y);
      const face = (await faceList())[hit.id];
      const flat = face?.surface === 'plane';
      setSelectedGeometry(null);
      // Right-clicking one of several keeps them all, so the menu's features take them all.
      if (!selection().faces.includes(hit.id)) setSelection({ faces: [hit.id], edges: [] });
      setContext({
        x: cx,
        y: cy,
        items: [
          ...madeByItems(face?.name),
          { label: flat ? 'New sketch' : 'New sketch, touching here', keys: flat ? keysOf('sketch') : undefined, command: 'menu.sketch', disabled: !on, run: () => startSketch(on!.plane, on!.placement) },
          { label: flat ? 'Normal to face' : 'Normal to surface here', keys: flat ? 'N' : undefined, disabled: !on, run: () => normalTo(on!.plane) },
          ...(flat && face ? [
            { label: 'Plane from this face', run: () => startFeature('plane') },
            { label: 'Section view here', run: () => setSection({ by: 'face', point: face.center, normal: normalize(face.normal), offset: 0, flip: false, faceName: face.name }) },
          ] : []),
          null,
          { label: 'Extrude', keys: keysOf('extrude'), disabled: !flat, run: () => startFeature('extrude') },
          { label: 'Hole', run: () => startFeature('hole') },
          { label: 'Shell', run: () => startFeature('shell') },
          { label: 'Offset face', run: () => startFeature('offset') },
          { label: 'Delete face', run: () => startFeature('delete-face') },
          noteItem(),
          ...partItems(m?.parts.findIndex((p) => p.faces.includes(hit.id)) ?? -1),
          fit,
        ],
      });
    } else if (hit?.kind === 'edge') {
      setSelectedGeometry(null);
      if (!selection().edges.includes(hit.id)) setSelection({ faces: [], edges: [hit.id] });
      const edge = (await edgeList())[hit.id];
      const part = m?.parts.findIndex((p) => p.edges.includes(hit.id)) ?? -1;
      const sheet = part >= 0 && sheetParts().some((x) => x.body === m!.parts[part].name);
      setContext({
        x: cx,
        y: cy,
        items: [
          ...madeByItems(edge?.name),
          ...(sheet ? [{ label: 'Flange', run: () => startFeature('flange') }] : []),
          { label: 'Fillet', keys: keysOf('fillet'), run: () => startFeature('fillet') },
          { label: 'Chamfer', run: () => startFeature('chamfer') },
          noteItem(),
          ...partItems(part),
          fit,
        ],
      });
    } else {
      setContext({
        x: cx,
        y: cy,
        items: [
          { label: 'New sketch', keys: keysOf('sketch'), run: beginSketch },
          { label: 'Plane', run: () => { clearSelection(); return startFeature('plane'); } },
          { label: 'Import STEP or STL', run: importFile },
          null,
          fit,
          iso,
          { label: 'Top view', keys: keysOf('view.top'), run: () => setView('top') },
          { label: 'Front view', keys: keysOf('view.front'), run: () => setView('front') },
          { label: 'Right view', keys: keysOf('view.right'), run: () => setView('right') },
          null,
          ...(hiddenParts().size ? [{ label: 'Show all parts', keys: keysOf('hide.none'), run: () => showAllParts() }] : []),
          { label: 'Show or hide planes', keys: keysOf('view.planes'), run: togglePlanes },
          { label: 'Show or hide sketches', keys: keysOf('view.sketches'), run: () => setSketchesHidden(!sketchesHidden()) },
        ],
      });
    }
  };

  const onDown = (e: PointerEvent) => {
    if (glProblem()) return;
    host.setPointerCapture(e.pointerId);
    letHeldGo();
    const [x, y] = rel(e);
    // A click elsewhere takes what was typed, and the keyboard goes back to the view with it.
    const ed = session()?.editing[0]();
    if (ed) {
      if (dimInput && dimInput.value !== ed.text) session()!.setDimension(ed.id, dimInput.value);
      else session()!.closeEditor();
    }
    const typing = document.activeElement;
    if (typing instanceof HTMLInputElement && typing.closest('[data-testid=dialog]')) typing.blur();
    const s = session();
    const sketch = !!s && e.button === 0;
    drag = { button: e.button, x, y, px: x, py: y, moved: false, sketch, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pivot: e.button === 2 ? rotationPivot(mesh(), renderer, x, y) : renderer.camera.target };
    if (!s && e.button === 0 && turn && onTurn(x, y)) drag.turn = { ...turn };
    else if (!s && e.button === 0 && arrow && onArrow(x, y)) {
      // Where on the head it was grabbed stays under the pointer.
      drag.arrow = { ...arrow };
      drag.grab = (arrowDepth(arrow, x, y) ?? arrow.depth) - arrow.depth;
    }
    if (sketch) s!.pointerDown(x, y, e.shiftKey, e.timeStamp);
    if (inAssembly() && e.button === 0 && !previewOpen()) drag.assembly = asmDown(renderer, x, y, e.shiftKey);
    e.preventDefault();
  };

  const onMove = (e: PointerEvent) => {
    if (glProblem()) return;
    const [x, y] = rel(e);
    const s = session();
    if (drag) {
      if (Math.hypot(x - drag.x, y - drag.y) > 3) drag.moved = true;
      const dx = x - drag.px, dy = y - drag.py;
      drag.px = x;
      drag.py = y;
      if (drag.assembly) return asmMove(x, y);
      if (drag.turn) {
        const deg = String(turnDegrees(drag.turn, x, y, e.shiftKey));
        if (deg !== String(values.degrees)) setValue('degrees', deg);
        return;
      }
      if (drag.arrow) {
        const raw = arrowDepth(drag.arrow, x, y);
        const text = raw === null ? null : String(Number(roundDepth(raw - (drag.grab ?? 0), drag.arrow.signed).toFixed(4)));
        if (text !== null && text !== String(values[drag.arrow.key])) setValue(drag.arrow.key, text);
        return;
      }
      if (drag.sketch) {
        s?.pointerMove(x, y, e.shiftKey);
        return;
      }
      if (!drag.moved) return;
      pointAt(null);
      // Left selects, so its drag draws a box. Right drag rotates. Middle drag pans, and so does Ctrl with right.
      if (drag.button === 0) {
        // What's drawn in a preview isn't there to be picked.
        if (previewOpen()) return;
        if (mode() !== 'pick-plane') setBox(boxFrom([drag.x, drag.y], [x, y]));
        return;
      }
      if (drag.button === 1 || drag.ctrl) renderer.camera.pan(dx, dy);
      else renderer.camera.orbit(dx, dy, drag.pivot, drag.alt);
      renderer.invalidate();
      return;
    }
    if (s) {
      s.pointerMove(x, y, e.shiftKey);
      const tool = s.tool[0]();
      setCursor(tool === 'picture' && !s.pictures.scaling[0]() ? (s.pictures.over === null ? '' : s.pictures.over === 'move' ? 'move' : s.pictures.over === 'turn' ? 'grab' : 'pointer') : tool === 'select' ? (s.hover ? 'pointer' : '') : 'crosshair');
      return;
    }
    if (previewOpen()) return;
    const hot = onArrow(x, y);
    const turning = !hot && onTurn(x, y);
    if (hot !== arrowHot || turning !== turnHot) {
      arrowHot = hot;
      turnHot = turning;
      renderer.invalidate();
    }
    setCursor(hot || turning ? 'grab' : '');
    noteAsmShift(e.shiftKey);
    shiftHeld = e.shiftKey;
    pointerIn(true);
    pointAt([x, y]);
    const fresh = hoverQueued === null;
    hoverQueued = [x, y];
    if (fresh) requestAnimationFrame(updateHover);
  };

  const onUp = (e: PointerEvent) => {
    if (!drag) return;
    const [x, y] = rel(e);
    const d = drag;
    drag = null;
    // A press on a handle that didn't drag is an ordinary click.
    if ((d.arrow || d.turn) && d.moved) return;
    if (d.assembly) asmUp(x, y, d.shift, renderer.pick(x, y));
    else if (d.sketch) session()?.pointerUp(x, y);
    else if (d.button === 2 && !d.moved) void openContext(x, y, e.clientX, e.clientY);
    else if (d.button === 0 && !session()) {
      const b = box();
      setBox(null);
      if (b) selectInBox(b, d.shift);
      else if (!d.moved) void click(x, y, d.shift);
    }
  };

  /** The regions a box takes, without those that lie behind a part. */
  const regionsInBox = (b: Rect) => {
    const taken = shownRegions().filter((r) => takesArea(b, r.region.loops.map((l) => l.map((p) => renderer.camera.project(toWorld(r.plane, p))))));
    const see = taken.length && !renderer.regionsOnTop && !seesThrough(renderer) ? renderer.seenIn(b) : null;
    return see ? taken.filter((r) => areaShows(r, b, see, renderer)) : taken;
  };

  /** The hidden parts of a model. One from before a dialog's feature has them by name, as the feature can add or join some. */
  const hiddenIn = (m: MeshData) => {
    const own = mesh();
    if (m === own) return m.parts.filter((_, i) => hiddenParts().has(i));
    const names = new Set([...hiddenParts()].map((i) => own?.parts[i]?.name));
    return m.parts.filter((p) => names.has(p.name));
  };

  const selectInBox = (b: Rect, adding: boolean) => {
    if (inAssembly()) return asmBox(withinBox(mesh(), renderer, b), adding, b.touch);
    const inside = regionsInBox(b);
    if (pickKind() === 'regions') {
      addRegions(inside.map((r) => ({ sketch: r.sketch, id: r.region.id })));
      const base = pickBase();
      const found = base ? withinBox(base.mesh, renderer, b, hiddenIn(base.mesh), true) : null;
      if (found) addPicks(found);
      return;
    }
    // A loft's profiles go in the order they're clicked, which a box doesn't have.
    if (pickKind() === 'axis' || pickKind() === 'sections' || REF_KINDS.has(pickKind()!)) return;
    const base = pickBase();
    if (!base) {
      const cur = selectedRegions();
      const sketch = cur && adding && inside.some((r) => r.sketch === cur.sketch) ? cur.sketch : inside[0]?.sketch;
      const ids = inside.filter((r) => r.sketch === sketch).map((r) => r.region.id);
      const kept = adding && cur?.sketch === sketch ? cur!.ids : [];
      setSelectedRegions(ids.length ? { sketch: sketch!, ids: [...new Set([...kept, ...ids])] } : adding ? cur : null);
    }
    const model = base ? base.mesh : mesh(), found = withinBox(model, renderer, b, model ? hiddenIn(model) : [], true);
    if (!found) return;
    if (base) return addPicks(found);
    const cur = selection();
    setSelection(adding ? { faces: [...new Set([...cur.faces, ...found.faces])], edges: [...new Set([...cur.edges, ...found.edges])] } : found);
  };

  const onLeave = () => {
    pointerIn(false);
    placingLeft();
    hoverQueued = null;
    hoverToken++;
    setHoverHit(null);
    setHoverLine(null);
    setHoverText('');
    setHoverPlane(null);
    setHoverRef(null);
    session()?.pointerLeft();
  };

  const editing = () => session()?.editing[0]();
  /** What's typed for the dimension that's open, and what it comes to so far. */
  const [typed, setTyped] = createSignal<{ id: number; text: string } | null>(null);
  createEffect(() => { editing(); setTyped(null); });
  const typedWorth = () => {
    const ed = editing(), c = ed && session()!.data.constraints.find((x) => x.id === ed.id);
    if (!c) return '';
    workedOut();
    return dimWorked({ type: c.type, value: numberOr(typed()?.id === ed.id ? typed()!.text : ed.text) }, namedValues());
  };

  return (
    <div class="viewport" ref={host} style={{ cursor: cursor() }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onLeave} onContextMenu={(e) => e.preventDefault()} data-testid="viewport">
      <canvas ref={glCanvas} class="layer" />
      <canvas ref={overlay} class="layer overlay" />
      <Show when={!glProblem()}><ViewCube onEnter={onLeave} /></Show>
      <ThicknessTip />
      <Show when={editing()}>
        {(ed) => (
          <div class="dim-edit" style={{ left: `${ed().x}px`, top: `${ed().y}px` }}>
            <input
              ref={dimInput}
              class="dim-input"
              value={ed().text}
              data-testid="dim-input"
              data-names=""
              aria-label="Dimension value"
              onPointerDown={(e) => e.stopPropagation()}
              onInput={(e) => setTyped({ id: ed().id, text: e.currentTarget.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') session()?.setDimension(ed().id, e.currentTarget.value);
                if (e.key === 'Escape') session()?.closeEditor();
                // There's only this one, so Tab stays in it, ready to be typed over.
                if (e.key === 'Tab') { e.preventDefault(); e.currentTarget.select(); }
              }}
            />
            <Show when={typedWorth()}><span class="dim-worth" data-testid="dim-worth">{typedWorth()}</span></Show>
          </div>
        )}
      </Show>
      <SizeFields />
      <SizeClash />
      <Show when={session()?.textEditing[0]()}>
        {(ed) => {
          // Read once: Enter closes the box, and its blur comes after, when there's no longer one to read.
          const id = ed().id;
          return (
          <textarea
            ref={(el) => queueMicrotask(() => {
              el.focus();
              const ahead = session()?.takeAhead();
              if (ahead) { el.value = ahead; el.setSelectionRange(ahead.length, ahead.length); } else el.select();
            })}
            class="dim-input text-input"
            rows={Math.max(1, ed().text.split('\n').length)}
            style={{ left: `${ed().x}px`, top: `${ed().y}px` }}
            value={ed().text}
            data-testid="text-input"
            aria-label="Text"
            spellcheck={false}
            onPointerDown={(e) => e.stopPropagation()}
            onInput={(e) => { e.currentTarget.rows = Math.max(1, e.currentTarget.value.split('\n').length); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              // Enter sets it, and Shift Enter starts a new line, as the kernel lays lines out a line's spacing apart.
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); session()?.setText(id, e.currentTarget.value); }
              if (e.key === 'Escape') session()?.textEditing[1](null);
            }}
            onBlur={(e) => { if (session()?.textEditing[0]()?.id === id) session()?.setText(id, e.currentTarget.value); }}
          />
          );
        }}
      </Show>
      <Show when={mode() === 'pick-plane'}>
        <div class="banner" onPointerDown={(e) => e.stopPropagation()}>Pick a plane or a flat face to sketch on<button class="link" onClick={() => setMode('part')}>Cancel</button></div>
      </Show>
      <Show when={context()}>{(c) => <ContextMenu {...c()} close={() => setContext(null)} />}</Show>
      <Show when={box()}>{(b) => <div class="select-box" classList={{ touch: b().touch }} data-testid="select-box" style={{ left: `${b().x}px`, top: `${b().y}px`, width: `${b().w}px`, height: `${b().h}px` }} />}</Show>
      <Show when={glProblem()}>{(p) => <GlNotice problem={p()} />}</Show>
    </div>
  );
}
