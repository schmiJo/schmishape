import { cornersOf, placeIn } from './pictures';
import { angleOf, arcPoints, circleThrough, dist2, drawn, isProjected, pointsOf, polyline, segPoints, splinePoints, type Con, type Ent, type V2 } from './geometry';
import { ellipseAt, isElliptic, keptAt, splineRound, splineThrough } from './curves';
import { FONT } from '../viewport/font';
import { createEffect, createRoot, on } from 'solid-js';
import { namedValues } from '../store/doc';
import { workedOut, type Env } from '../store/worked';
import { lit } from '../store/ui';
import { view } from '../viewport/instance';
import { dimLabelText, defaultPlace, dimWorked, layoutDimension, shortened, type DimLayout, type DimSpace } from './dimension';
import { looseEnds } from './ends';
import { fmt, type SketchSession, type Snap } from './session';
import { onTheme } from '../ui/theme';
import { isPartEdge, isPartRef, partIndex, partOf, wholePts } from './parts';

const LIGHT = {
  INK: '#15181B', LOOSE: '#2E6BB0', MARKER: '#D97E00', OXIDE: '#B5321A', MARKER_SOFT: '#F0A63C',
  /** Geometry linked to a part: it's fixed, so never loose, and this says where it came from. */
  LINKED: '#7A4E9E',
  /** Dimensions, and the sizes in them that only measure. */
  QUIET: 'rgba(31,36,40,0.62)',
  /** What an expression comes to, beside it. */
  WORKED: '#6B747B',
  GLYPH_BG: 'rgba(255,255,255,0.94)', GLYPH_LINE: 'rgba(120,132,144,0.6)', READOUT: '#8A5300', REGION: 'rgba(40,70,110,0.07)',
  /** Beside a line, where light ones can lie on a part that's light itself. Dark ones need none. */
  EDGING: '',
};
const DARK: typeof LIGHT = {
  INK: '#F0F2F3', LOOSE: '#8CC1FA', MARKER: '#FFB61E', OXIDE: '#FF9A80', MARKER_SOFT: '#E09A35', LINKED: '#D0AEF0', QUIET: 'rgba(227,230,232,0.75)',
  WORKED: '#A3ABB1', GLYPH_BG: 'rgba(33,37,40,0.94)', GLYPH_LINE: 'rgba(120,132,144,0.6)', READOUT: '#F2BD63', REGION: 'rgba(140,180,235,0.1)', EDGING: 'rgba(22,25,27,0.6)',
};
let { INK, LOOSE, MARKER, OXIDE, MARKER_SOFT, LINKED, QUIET, WORKED, GLYPH_BG, GLYPH_LINE, READOUT, REGION, EDGING } = LIGHT;
onTheme((dark) => ({ INK, LOOSE, MARKER, OXIDE, MARKER_SOFT, LINKED, QUIET, WORKED, GLYPH_BG, GLYPH_LINE, READOUT, REGION, EDGING } = dark ? DARK : LIGHT));

function path(ctx: CanvasRenderingContext2D, s: SketchSession, pts: V2[]) {
  ctx.beginPath();
  pts.forEach((p, i) => {
    const q = s.screen(p);
    if (i) ctx.lineTo(q[0], q[1]);
    else ctx.moveTo(q[0], q[1]);
  });
}

/** Strokes the path in its color, set off from what it lies on where that's needed. */
function inkIn(ctx: CanvasRenderingContext2D) {
  if (EDGING) {
    const { strokeStyle, lineWidth } = ctx;
    ctx.strokeStyle = EDGING;
    ctx.lineWidth = lineWidth + 2;
    ctx.stroke();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
  }
  ctx.stroke();
}

function drawRegions(ctx: CanvasRenderingContext2D, s: SketchSession) {
  ctx.fillStyle = REGION;
  for (const r of s.regions) {
    ctx.beginPath();
    for (const loop of [r.outer, ...r.holes]) {
      let first = true;
      for (const seg of loop) {
        for (const p of segPoints(seg)) {
          const q = s.screen(p);
          if (first) { ctx.moveTo(q[0], q[1]); first = false; }
          else ctx.lineTo(q[0], q[1]);
        }
      }
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
}

const entityFree = (e: Ent, free: Set<string>) => pointsOf(e).some((q) => free.has(q.ref)) || free.has(`${e.id}.radius`) || (isElliptic(e) && free.has(`${e.id}`));

function strokeEntity(ctx: CanvasRenderingContext2D, s: SketchSession, e: Ent, free: Set<string>, selected: Set<string>) {
  const key = String(e.id);
  const pts = polyline(e);
  if (!pts.length) return;
  const on = selected.has(key), over = s.hover === key || s.snap?.edge === key || s.snap?.cross === key || s.offsetHover.includes(e.id);
  const shown = drawn(e);
  ctx.strokeStyle = on ? MARKER : over ? MARKER_SOFT : isProjected(e) ? LINKED : entityFree(e, free) ? LOOSE : INK;
  ctx.lineWidth = on || over ? 1.75 : 1.25;
  ctx.setLineDash(shown.construction ? DOTTED : []);
  path(ctx, s, pts);
  inkIn(ctx);
  ctx.setLineDash([]);
}

/** Each text's letters, as the kernel sets them, and a box round it while it's picked or under the pointer. */
function drawTexts(ctx: CanvasRenderingContext2D, s: SketchSession, selected: Set<string>) {
  for (const t of s.texts()) {
    const key = String(t.id);
    const on = selected.has(key), over = s.hover === key;
    ctx.strokeStyle = on ? MARKER : over ? MARKER_SOFT : INK;
    ctx.lineWidth = on || over ? 1.5 : 1.1;
    for (const piece of s.textOutlines.get(t.id) ?? []) {
      path(ctx, s, piece);
      inkIn(ctx);
    }
    if (!on && !over) continue;
    const b = s.textBox(t);
    if (!b) continue;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.strokeRect(b.x0 - 3, b.y0 - 3, b.x1 - b.x0 + 6, b.y1 - b.y0 + 6);
    ctx.setLineDash([]);
  }
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawOrigin(ctx: CanvasRenderingContext2D, s: SketchSession, selected: Set<string>) {
  const [x, y] = s.screen([0, 0]);
  const on = selected.has('origin') || s.hover === 'origin';
  ctx.strokeStyle = on ? MARKER : INK;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, Math.PI * 2);
  ctx.stroke();
  dot(ctx, x, y, 1.2, on ? MARKER : INK);
}

function glyphPath(ctx: CanvasRenderingContext2D, type: string, x: number, y: number) {
  ctx.beginPath();
  const r = 3.8;
  switch (type) {
    case 'horizontal': ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); break;
    case 'vertical': ctx.moveTo(x, y - r); ctx.lineTo(x, y + r); break;
    case 'parallel': ctx.moveTo(x - 3, y + r); ctx.lineTo(x, y - r); ctx.moveTo(x + 0.5, y + r); ctx.lineTo(x + 3.5, y - r); break;
    case 'perpendicular': ctx.moveTo(x - r, y + r); ctx.lineTo(x + r, y + r); ctx.moveTo(x, y + r); ctx.lineTo(x, y - r); break;
    case 'equal': ctx.moveTo(x - r, y - 2); ctx.lineTo(x + r, y - 2); ctx.moveTo(x - r, y + 2); ctx.lineTo(x + r, y + 2); break;
    case 'tangent': ctx.arc(x, y - 1, 3, 0, Math.PI * 2); ctx.moveTo(x - r, y + 3.5); ctx.lineTo(x + r, y + 3.5); break;
    case 'concentric': ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.moveTo(x + 2, y); ctx.arc(x, y, 2, 0, Math.PI * 2); break;
    case 'midpoint': ctx.moveTo(x - r, y + 3); ctx.lineTo(x, y - 4); ctx.lineTo(x + r, y + 3); ctx.closePath(); break;
    case 'symmetric': ctx.moveTo(x - r, y - 3); ctx.lineTo(x - 1, y); ctx.lineTo(x - r, y + 3); ctx.moveTo(x + r, y - 3); ctx.lineTo(x + 1, y); ctx.lineTo(x + r, y + 3); break;
    case 'fix': ctx.moveTo(x - r, y + 3.5); ctx.lineTo(x + r, y + 3.5); ctx.moveTo(x, y + 3.5); ctx.lineTo(x, y - 2); ctx.moveTo(x + 2, y - 3.5); ctx.arc(x, y - 3.5, 2, 0, Math.PI * 2); break;
    case 'coincident': ctx.arc(x, y, 2.6, 0, Math.PI * 2); break;
    default: ctx.arc(x, y, 3, 0, Math.PI * 2);
  }
  ctx.stroke();
}

function drawGlyphs(ctx: CanvasRenderingContext2D, s: SketchSession, selected: Set<string>) {
  const stack = new Map<number, number>();
  const place = (key: string, c: Con, x: number, y: number) => {
    const on = selected.has(key) || s.hover === key;
    const w = 15, h = 15;
    ctx.fillStyle = GLYPH_BG;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, 2);
    ctx.fill();
    ctx.strokeStyle = GLYPH_LINE;
    ctx.lineWidth = 0.75;
    ctx.stroke();
    ctx.strokeStyle = on ? MARKER : INK;
    ctx.lineWidth = 1;
    glyphPath(ctx, c.type, x, y);
    s.labels.push({ key, x: x - w / 2, y: y - h / 2, w, h });
  };
  const anchor = (ref: string | undefined): { x: number; y: number; ent?: number } | null => {
    if (!ref) return null;
    const p = s.pointAt(ref);
    if (p) {
      const q = s.screen(p);
      return { x: q[0], y: q[1] };
    }
    const e = s.entity(Number(ref));
    if (!e) return null;
    const pts = polyline(e);
    const mid = pts[Math.floor(pts.length / 2)];
    const a = e.type === 'line' ? ([(e.start![0] + e.end![0]) / 2, (e.start![1] + e.end![1]) / 2] as V2) : mid;
    // A part's edge that's just been tied to isn't anywhere until the kernel has said where.
    if (!a) return null;
    const q = s.screen(a);
    return { x: q[0], y: q[1], ent: e.id };
  };
  const normalOffset = (e: Ent | undefined): [number, number] => {
    if (e?.type !== 'line') return [12, -12];
    const a = s.screen(e.start!), b = s.screen(e.end!);
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [(-dy / l) * 14, (dx / l) * 14];
  };
  for (const c of s.data.constraints) {
    if (c.value !== undefined || c.type === 'coincident' || s.conHidden(c)) continue;
    const key = `c${c.id}`;
    const refs = c.type === 'midpoint' ? [c.line] : c.type === 'fix' ? [c.what] : c.type === 'symmetric' ? [c.about] : c.type === 'tangent' ? [c.a] : [c.a, c.b];
    for (const ref of refs) {
      const at = anchor(ref);
      if (!at) continue;
      const count = at.ent ? stack.get(at.ent) ?? 0 : 0;
      if (at.ent) stack.set(at.ent, count + 1);
      const [ox, oy] = normalOffset(at.ent ? s.entity(at.ent) : undefined);
      const along = count * 17;
      const n = Math.hypot(ox, oy) || 1;
      place(key, c, at.x + ox + (-oy / n) * along, at.y + oy + (ox / n) * along);
    }
  }
}

function drawLayout(ctx: CanvasRenderingContext2D, s: DimSpace, l: DimLayout, color: string) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [a, b] of l.lines) {
    const p = s.screen(a), q = s.screen(b);
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
  }
  for (const curve of l.curves) {
    curve.forEach((v, i) => {
      const q = s.screen(v);
      if (i) ctx.lineTo(q[0], q[1]);
      else ctx.moveTo(q[0], q[1]);
    });
  }
  inkIn(ctx);
  for (const h of l.heads) {
    const a = s.screen(h.at), b = s.screen(h.from);
    const t = Math.atan2(a[1] - b[1], a[0] - b[0]);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(a[0] - Math.cos(t - 0.3) * 7, a[1] - Math.sin(t - 0.3) * 7);
    ctx.lineTo(a[0] - Math.cos(t + 0.3) * 7, a[1] - Math.sin(t + 0.3) * 7);
    ctx.closePath();
    ctx.fill();
  }
}

/** `worked` is what the text comes to, if it's an expression, and goes after it in a quieter colour. */
function drawLabel(ctx: CanvasRenderingContext2D, s: DimSpace & { labels?: SketchSession['labels'] }, at: V2, text: string, color: string, key?: string, worked = '') {
  const [x, y] = s.screen(at);
  ctx.font = `500 11px ${FONT}`;
  const own = ctx.measureText(text).width, more = worked ? ctx.measureText(` ${worked}`).width : 0;
  const w = own + more + 8;
  const h = 15;
  ctx.fillStyle = GLYPH_BG;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, 2);
  ctx.fill();
  ctx.strokeStyle = GLYPH_LINE;
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x - more / 2, y + 0.5);
  if (worked) {
    ctx.fillStyle = WORKED;
    ctx.textAlign = 'right';
    ctx.fillText(worked, x + w / 2 - 4, y + 0.5);
  }
  if (key) s.labels?.push({ key, x: x - w / 2, y: y - h / 2, w, h, text, worked });
}

function drawDimension(ctx: CanvasRenderingContext2D, s: SketchSession, c: Con, env: Env) {
  const place = s.placeOf(c);
  const layout = place ? layoutDimension(s, c, place) : null;
  if (!layout) return;
  const key = `c${c.id}`;
  const on = s.selection[0]().includes(key) || s.hover === key || !!lit()?.dims.some((d) => d.id === c.id && d.feature === s.featureId);
  const clashes = !!s.clash[0]()?.rows.some((r) => r.id === c.id);
  drawLayout(ctx, s, layout, on ? MARKER : clashes ? OXIDE : QUIET);
  // While its box is open, the box is the label.
  if (s.editing[0]()?.id === c.id) return;
  const text = dimLabelText(c);
  drawLabel(ctx, s, layout.label, on ? text : shortened(text), on ? MARKER : clashes ? OXIDE : c.reference ? QUIET : INK, key, dimWorked(c, env));
}

/** A dimension of a sketch that isn't open, for showing where a variable is used. */
export function drawLitDimension(ctx: CanvasRenderingContext2D, s: DimSpace, c: Con, place: V2 | undefined) {
  const at = place ?? defaultPlace(s, c), layout = at && layoutDimension(s, c, at);
  if (!layout) return;
  drawLayout(ctx, s, layout, MARKER);
  drawLabel(ctx, s, layout.label, shortened(dimLabelText(c)), MARKER, undefined, dimWorked(c, namedValues()));
}

function readout(ctx: CanvasRenderingContext2D, x: number, y: number, text: string) {
  ctx.font = `500 11px ${FONT}`;
  const w = ctx.measureText(text).width + 7;
  ctx.fillStyle = GLYPH_BG;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 7.5, w, 15, 2);
  ctx.fill();
  ctx.strokeStyle = GLYPH_LINE;
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.fillStyle = READOUT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}

const DOTTED = [4, 3];

function drawDraft(ctx: CanvasRenderingContext2D, s: SketchSession) {
  drawDraftShape(ctx, s);
  ctx.setLineDash([]);
}

function drawDraftShape(ctx: CanvasRenderingContext2D, s: SketchSession) {
  const d = s.draft;
  if (!d) return;
  const end = s.snap?.p ?? s.cursor;
  ctx.strokeStyle = MARKER;
  ctx.lineWidth = 1.25;
  if (s.constructing[0]() && d.kind !== 'dim' && d.kind !== 'box') ctx.setLineDash(DOTTED);
  if (d.kind === 'line') {
    path(ctx, s, [d.start, end]);
    ctx.stroke();
    const a = s.screen(d.start), b = s.screen(end);
    readout(ctx, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 15, fmt(dist2(d.start, end)));
  } else if (d.kind === 'rect') {
    const c: V2[] = [d.a, [end[0], d.a[1]], end, [d.a[0], end[1]], d.a];
    path(ctx, s, c);
    ctx.stroke();
    const a = s.screen(c[0]), b = s.screen(c[1]), e = s.screen(c[2]);
    readout(ctx, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 14, fmt(Math.abs(end[0] - d.a[0])));
    readout(ctx, (b[0] + e[0]) / 2 + 26, (b[1] + e[1]) / 2, fmt(Math.abs(end[1] - d.a[1])));
  } else if (d.kind === 'rect-center') {
    const w = Math.abs(end[0] - d.c[0]), h = Math.abs(end[1] - d.c[1]);
    const c: V2[] = [[d.c[0] - w, d.c[1] - h], [d.c[0] + w, d.c[1] - h], [d.c[0] + w, d.c[1] + h], [d.c[0] - w, d.c[1] + h], [d.c[0] - w, d.c[1] - h]];
    path(ctx, s, c);
    ctx.stroke();
    const a = s.screen(c[0]), b = s.screen(c[1]), e = s.screen(c[2]);
    readout(ctx, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 14, fmt(w * 2));
    readout(ctx, (b[0] + e[0]) / 2 + 26, (b[1] + e[1]) / 2, fmt(h * 2));
  } else if (d.kind === 'spline') {
    const pts = [...d.pts, end];
    // Just as it will be, whatever is clicked next. A last point still on the one before it isn't one yet.
    const made = (s.snap?.closes && splineRound(d.pts)?.shape) || (splineThrough(pts) ?? splineThrough(d.pts)), curve = made ? splinePoints(made.points, made.degree, made.knots) : d.pts;
    path(ctx, s, curve);
    ctx.stroke();
    for (const p of d.pts) {
      const [x, y] = s.screen(p);
      dot(ctx, x, y, s.snap?.closes && p === d.pts[0] ? 4 : 2.4, MARKER);
      if (s.snap?.closes && p === d.pts[0]) readout(ctx, x + 34, y - 16, 'Close');
    }
  } else if (d.kind === 'circle') {
    const r = dist2(d.c, end);
    path(ctx, s, arcPoints(d.c, r, 0, Math.PI * 2));
    ctx.stroke();
    const a = s.screen(end);
    readout(ctx, a[0] + 26, a[1] - 14, `Ø${fmt(r * 2)}`);
  } else if (d.kind === 'ellipse') {
    if (!d.m) {
      path(ctx, s, [d.c, end]);
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      const a = s.screen(end);
      readout(ctx, a[0] + 26, a[1] - 14, `R${fmt(dist2(d.c, end))}`);
    } else {
      const { minor } = s.ellipseMinor(d.c, d.m, s.snap ?? { p: s.cursor }), e = { id: -1, type: 'ellipse', center: d.c, major: d.m, minor } as Ent;
      if (minor > 1e-9) {
        path(ctx, s, polyline(e));
        ctx.stroke();
      }
      ctx.setLineDash([4, 4]);
      path(ctx, s, [d.m, d.c, minor > 1e-9 ? ellipseAt(e, Math.PI / 2).p : d.c]);
      ctx.stroke();
      ctx.setLineDash([]);
      const a = s.screen(end);
      readout(ctx, a[0] + 26, a[1] - 14, `R${fmt(minor)}`);
    }
  } else if (d.kind === 'circle-3pt') {
    const circle = d.pts.length === 2 ? circleThrough(d.pts[0], d.pts[1], end) : null;
    if (circle) {
      path(ctx, s, arcPoints(circle.center, circle.radius, 0, Math.PI * 2));
      ctx.stroke();
      const a = s.screen(end);
      readout(ctx, a[0] + 26, a[1] - 14, `Ø${fmt(circle.radius * 2)}`);
    } else {
      path(ctx, s, [...d.pts, end]);
      ctx.stroke();
    }
    for (const p of d.pts) {
      const [x, y] = s.screen(p);
      dot(ctx, x, y, 2.4, MARKER);
    }
  } else if (d.kind === 'arc-tangent') {
    const arc = s.tangentArc(d.start, d.tangent, end);
    if (arc) {
      path(ctx, s, arcPoints(arc.center, arc.radius, angleOf(arc.center, arc.start), angleOf(arc.center, arc.end)));
      ctx.stroke();
      const a = s.screen(end);
      readout(ctx, a[0] + 26, a[1] - 14, `R${fmt(arc.radius)}`);
    }
  } else if (d.kind === 'arc') {
    if (!d.b) {
      path(ctx, s, [d.a, end]);
      ctx.stroke();
    } else {
      const arc = s.arcThrough(d.a, d.b, end);
      if (arc) {
        path(ctx, s, arcPoints(arc.center, arc.radius, angleOf(arc.center, arc.start), angleOf(arc.center, arc.end)));
        ctx.stroke();
        const a = s.screen(end);
        readout(ctx, a[0] + 26, a[1] - 14, `R${fmt(arc.radius)}`);
      }
    }
  } else if (d.kind === 'arc-center') {
    if (!d.s) {
      path(ctx, s, [d.c, end]);
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      const a = s.screen(end);
      readout(ctx, a[0] + 26, a[1] - 14, `R${fmt(dist2(d.c, end))}`);
    } else {
      path(ctx, s, arcPoints(d.c, dist2(d.c, d.s), angleOf(d.c, d.s), angleOf(d.c, end)));
      ctx.stroke();
    }
  } else if (d.kind === 'slot') {
    const shape = d.b ? s.slotShape(d.a, d.b, end) : null;
    if (!d.b || !shape) {
      path(ctx, s, [d.a, d.b ?? end]);
      ctx.stroke();
      const a = s.screen(d.a), b = s.screen(d.b ?? end);
      readout(ctx, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 15, fmt(dist2(d.a, d.b ?? end)));
    } else {
      const ta = angleOf(d.a, shape.a1), tb = angleOf(d.b, shape.b2);
      path(ctx, s, [...arcPoints(d.b, shape.r, tb, tb + Math.PI), ...arcPoints(d.a, shape.r, ta, ta + Math.PI), shape.b2]);
      ctx.stroke();
      const e = s.screen(end);
      readout(ctx, e[0] + 26, e[1] - 14, `${fmt(shape.r * 2)} wide`);
    }
  } else if (d.kind === 'polygon') {
    const n = s.polygonSides[0]();
    const pts = s.polygonCorners(d.c, end, n);
    path(ctx, s, [...pts, pts[0]]);
    ctx.stroke();
    ctx.setLineDash([4, 4]);
    path(ctx, s, arcPoints(d.c, dist2(d.c, end), 0, Math.PI * 2));
    ctx.stroke();
    ctx.setLineDash([]);
    const e = s.screen(end);
    readout(ctx, e[0] + 30, e[1] - 14, `${n} sides`);
  } else if (d.kind === 'dim') {
    // The real dimension, with its current value, following the cursor until it's placed.
    const m = s.dimensionPreview();
    const layout = m ? layoutDimension(s, m, s.cursor) : null;
    if (m && layout) {
      drawLayout(ctx, s, layout, MARKER);
      drawLabel(ctx, s, layout.label, dimLabelText(m), MARKER);
    }
  } else if (d.kind === 'offset') {
    const o = s.offsetPreview();
    if (o && typeof o !== 'string') {
      for (const e of o.ents) {
        path(ctx, s, polyline(e as Ent));
        ctx.stroke();
      }
      const at = s.screen(s.cursor);
      readout(ctx, at[0] + 30, at[1] - 14, fmt(Math.abs(o.d)));
    } else if (typeof o === 'string') {
      const at = s.screen(s.cursor);
      readout(ctx, at[0] + 30, at[1] - 14, 'Too far');
    }
    for (const c of d.chains) for (const l of c.links) {
      ctx.save();
      ctx.lineWidth = 1.75;
      path(ctx, s, polyline(l.e));
      ctx.stroke();
      ctx.restore();
    }
  } else if (d.kind === 'box') {
    const x = Math.min(d.a[0], d.b[0]), y = Math.min(d.a[1], d.b[1]);
    ctx.fillStyle = 'rgba(255,182,30,0.12)';
    ctx.fillRect(x, y, Math.abs(d.b[0] - d.a[0]), Math.abs(d.b[1] - d.a[1]));
    ctx.lineWidth = 1;
    // Dashed when it takes what it touches.
    ctx.setLineDash(d.b[0] < d.a[0] ? [4, 3] : []);
    ctx.strokeRect(x + 0.5, y + 0.5, Math.abs(d.b[0] - d.a[0]), Math.abs(d.b[1] - d.a[1]));
  }
}

/** The little constraint icons by the cursor, saying what the snap would make true. */
function snapTags(n: Snap): string[] {
  const tags: string[] = [];
  if (n.corner || n.perp) tags.push('perpendicular');
  if (n.h) tags.push('horizontal');
  if (n.v) tags.push('vertical');
  if (n.para) tags.push('parallel');
  if (n.tangent) tags.push('tangent');
  if (n.mid) tags.push('midpoint');
  if (n.ref || n.cross || (n.edge && !n.tangent && !n.perp)) tags.push('coincident');
  if (n.alignX) tags.push('vertical');
  if (n.alignY) tags.push('horizontal');
  return tags;
}

/** A ring round each end that meets nothing, as an area is open there. Not while something's being drawn, which has one of its own. */
function drawLooseEnds(ctx: CanvasRenderingContext2D, s: SketchSession) {
  if (s.draft) return;
  ctx.strokeStyle = MARKER;
  ctx.lineWidth = 1.25;
  for (const { p } of looseEnds(s.shown())) {
    const [x, y] = s.screen(p);
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    inkIn(ctx);
  }
}

function drawSnap(ctx: CanvasRenderingContext2D, s: SketchSession) {
  const n = s.snap;
  if (!n || s.pointerOff()) return;
  const [x, y] = s.screen(n.p);
  ctx.strokeStyle = MARKER;
  ctx.fillStyle = MARKER;
  ctx.lineWidth = 1.25;
  if (n.ref) {
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.stroke();
  } else if (n.mid) {
    ctx.beginPath();
    ctx.moveTo(x - 5, y + 4); ctx.lineTo(x, y - 5); ctx.lineTo(x + 5, y + 4); ctx.closePath();
    ctx.stroke();
  } else if (n.edge) {
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4);
    ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4);
    ctx.stroke();
  } else {
    dot(ctx, x, y, 2, MARKER);
  }
  // Dashed guides back to whatever this lines up with.
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  for (const ref of [n.alignX, n.alignY]) {
    const p = ref ? s.pointAt(ref) : null;
    if (!p) continue;
    const q = s.screen(p);
    ctx.beginPath();
    ctx.moveTo(q[0], q[1]);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // The right angle itself, marked in the corner it makes, in the sketch's own plane.
  if (n.corner) {
    const c = n.corner.at;
    const len = Math.hypot(n.corner.along[0], n.corner.along[1]) || 1;
    const u: V2 = [n.corner.along[0] / len, n.corner.along[1] / len];
    const here: V2 = [n.p[0] - c[0], n.p[1] - c[1]];
    const hl = Math.hypot(here[0], here[1]) || 1;
    const w: V2 = [here[0] / hl, here[1] / hl];
    const k = s.camera.worldPerPixel * 9;
    const back: V2 = [c[0] - u[0] * k, c[1] - u[1] * k];
    const a = s.screen(back), b = s.screen([back[0] + w[0] * k, back[1] + w[1] * k]), d = s.screen([c[0] + w[0] * k, c[1] + w[1] * k]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(d[0], d[1]);
    ctx.stroke();
  }
  const tags = [...new Set(snapTags(n))];
  tags.forEach((t, i) => {
    const gx = x + 17 + i * 18, gy = y + 17;
    ctx.fillStyle = GLYPH_BG;
    ctx.beginPath();
    ctx.roundRect(gx - 8, gy - 8, 16, 16, 2);
    ctx.fill();
    ctx.strokeStyle = MARKER;
    ctx.lineWidth = 1;
    ctx.stroke();
    glyphPath(ctx, t, gx, gy);
  });
}

function drawExtend(ctx: CanvasRenderingContext2D, s: SketchSession) {
  if (!s.extending) return;
  ctx.strokeStyle = MARKER;
  ctx.lineWidth = 1.75;
  ctx.setLineDash([5, 4]);
  path(ctx, s, s.extending);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** A pattern's copies as they'd come out, and the point a circular one turns about. */
function drawPattern(ctx: CanvasRenderingContext2D, s: SketchSession) {
  const p = s.pattern[0]();
  if (!p) return;
  ctx.strokeStyle = MARKER;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([5, 3]);
  for (const e of s.patternCopies()) {
    const pts = polyline(e as Ent);
    if (pts.length) {
      path(ctx, s, pts);
      ctx.stroke();
    } else if (e.at) {
      const [x, y] = s.screen(e.at);
      dot(ctx, x, y, 2.4, MARKER);
    }
  }
  ctx.setLineDash([]);
  if (p.kind === 'circular') {
    const [x, y] = s.screen(p.centerAt);
    ctx.strokeStyle = MARKER;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y);
    ctx.moveTo(x, y - 9); ctx.lineTo(x, y + 9);
    ctx.stroke();
  }
}

function drawTrim(ctx: CanvasRenderingContext2D, s: SketchSession) {
  if (!s.trimming) return;
  ctx.strokeStyle = MARKER;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  path(ctx, s, s.trimming);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** A part's corner or edge under the pointer or selected, or another sketch's curve, drawn where it is in the model, not flattened onto the sketch. */
function drawPartPicks(ctx: CanvasRenderingContext2D, s: SketchSession, selected: Set<string>) {
  for (const ref of s.partHover) {
    const pts = (s.otherCurve(ref) ?? []).map((p) => s.camera.project(p));
    if (pts.length === 1) { ringed(ctx, pts[0][0], pts[0][1], MARKER_SOFT); continue; }
    ctx.strokeStyle = MARKER_SOFT;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  const g = s.part;
  if (!g) return;
  const keys = new Set([...selected, ...s.partHover, ...[s.hover, s.snap?.edge, s.snap?.ref, s.snap?.mid].filter((k): k is string => !!k)].filter((k) => isPartRef(partOf(k))));
  const taken = s.draft?.kind === 'offset' ? s.draft.chains.flatMap((c) => c.links.map((l) => l.e.id)).filter((id) => id < 0).map((id) => `pe${-1 - id}`) : [];
  for (const key of [...keys, ...taken]) {
    const color = selected.has(key) || taken.includes(key) ? MARKER : MARKER_SOFT;
    if (isPartEdge(key)) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (const pts of wholePts(g, partIndex(key))) pts.forEach((p, i) => {
        const [x, y] = s.camera.project(p);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
    } else {
      const at = key.includes('.') ? g.edges[partIndex(partOf(key))]?.center : g.corners[partIndex(key)]?.p;
      if (!at) continue;
      const [x, y] = s.camera.project(at);
      ringed(ctx, x, y, color);
    }
  }
}
function ringed(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.stroke();
  dot(ctx, x, y, 2.4, color);
}

// An expression's value is drawn once it's known.
createRoot(() => createEffect(on(workedOut, () => view.redraw(), { defer: true })));

/** The picture the tool is at: its frame, what it's taken hold of by, and the two places its scale is set by. */
function drawPicture(ctx: CanvasRenderingContext2D, s: SketchSession) {
  const t = s.pictures, p = t.current();
  if (s.tool[0]() !== 'picture' || !p || p.hidden) return;
  ctx.strokeStyle = MARKER;
  ctx.lineWidth = 1;
  const corners = cornersOf(p), marks = t.scaling[0]();
  path(ctx, s, [...corners, corners[0]]);
  ctx.stroke();
  if (marks) {
    const at = marks.map((m) => s.screen(placeIn(p, m))), to = at[1] ?? (at.length ? s.screen(s.cursor) : null);
    if (to) {
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(...at[0]);
      ctx.lineTo(...to);
      ctx.stroke();
    }
    // A cross, so what's under it stays in sight.
    for (const [x, y] of at) {
      ctx.beginPath();
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + a * 3, y + b * 3); ctx.lineTo(x + a * 9, y + b * 9); }
      ctx.stroke();
    }
    return;
  }
  const { from, at } = t.knob(p);
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...at);
  ctx.stroke();
  dot(ctx, at[0], at[1], t.over === 'turn' ? 5 : 4, MARKER);
  corners.forEach((c, i) => { const [x, y] = s.screen(c), r = t.over === i ? 4.5 : 3.5; ctx.fillStyle = MARKER; ctx.fillRect(x - r, y - r, r * 2, r * 2); });
}

export function drawSketch(ctx: CanvasRenderingContext2D, s: SketchSession) {
  // What was under the pointer isn't any more once the view has gone elsewhere, as when F fits it.
  if (!s.draft && s.pointerOff()) s.snap = s.hover = null;
  s.labels = [];
  const selected = new Set(s.selection[0]());
  const free = new Set(s.analysis[0]().free);
  drawRegions(ctx, s);
  drawPartPicks(ctx, s, selected);
  drawOrigin(ctx, s, selected);
  const shown = s.shown();
  for (const e of shown) strokeEntity(ctx, s, e, free, selected);
  drawTexts(ctx, s, selected);
  // Selecting a point shows its coincident constraints, so they can be picked and removed.
  for (const c of s.data.constraints) {
    if (c.type !== 'coincident' || s.conHidden(c)) continue;
    const showing = [c.a, c.b].some((r) => r && selected.has(r)) || selected.has(`c${c.id}`);
    if (!showing) continue;
    const at = s.pointAt(c.a!) ?? s.pointAt(c.b!);
    if (!at) continue;
    const [x, y] = s.screen(at);
    ctx.fillStyle = GLYPH_BG;
    ctx.beginPath();
    ctx.roundRect(x + 8, y - 21, 15, 15, 2);
    ctx.fill();
    ctx.strokeStyle = selected.has(`c${c.id}`) || s.hover === `c${c.id}` ? MARKER : INK;
    ctx.lineWidth = 1.2;
    glyphPath(ctx, 'coincident', x + 15.5, y - 13.5);
    s.labels.push({ key: `c${c.id}`, x: x + 8, y: y - 21, w: 15, h: 15 });
  }
  for (const e of shown) {
    for (const { ref, p } of s.handles(e)) {
      if (/\.[pt]\d+$/.test(ref) && !s.drawnThrough(e.id) && !selected.has(String(e.id)) && !selected.has(ref) && s.hover !== String(e.id) && s.hover !== ref) continue;
      const [x, y] = s.screen(p);
      const on = selected.has(ref), over = s.hover === ref;
      const isCenter = ref.endsWith('.center');
      dot(ctx, x, y, on || over ? 3.2 : isCenter ? 1.6 : 2.1, on ? MARKER : over ? MARKER_SOFT : isProjected(e) ? LINKED : free.has(ref) || (/\.t\d+$/.test(ref) && !keptAt(e) && entityFree(e, free)) ? LOOSE : INK);
    }
  }
  drawLooseEnds(ctx, s);
  drawGlyphs(ctx, s, selected);
  // Last, so a value is never hidden behind an icon.
  const env = namedValues();
  for (const c of s.data.constraints) if (c.value !== undefined && !s.conHidden(c)) drawDimension(ctx, s, c, env);
  drawDraft(ctx, s);
  drawTrim(ctx, s);
  drawExtend(ctx, s);
  drawPattern(ctx, s);
  drawSnap(ctx, s);
  drawPicture(ctx, s);
}
