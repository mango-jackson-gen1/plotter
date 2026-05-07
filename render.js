// Per-stroke render pipeline:
//   1. user points (x, y, width)
//   2. apply end-taper preset to width array
//   3. catmull-rom smooth centerline
//   4. fancyCurve closed polygon
//   5. fill: drybrush (offset polylines + dropouts) | hatch | outline
//   6. multi-pass: replicate with small jitter
//   7. (optional) connection thread to previous stroke
//
// Output: { centerline, polygon, polylines, connection } — every drawable
// thing is an open polyline so the AxiDraw plot is path-faithful (no fills).

import { Polyline } from './lib/bezmerizing.js';
import { hatch } from './lib/hatch.js';

// --- helpers --------------------------------------------------------------

export function bboxOf(pts) {
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  for (const [x, y] of pts) {
    if (x < xmin) xmin = x;
    if (y < ymin) ymin = y;
    if (x > xmax) xmax = x;
    if (y > ymax) ymax = y;
  }
  return { min: [xmin, ymin], max: [xmax, ymax], size: [xmax - xmin, ymax - ymin] };
}

// Mulberry32 — small fast deterministic PRNG so a `seed` reproduces a look.
function prng(seed) {
  let a = (seed | 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Pad widths array based on end-taper preset.
//   needle:       sharp point at end only (start blunt, end → 0)
//   blunt:        no padding, ends are user-set widths
//   symmetric:    sharp points at both ends
//   wedge_start:  sharp point at start only
function applyEndTaper(widths, taper) {
  const head = widths[0] ?? 1;
  const tail = widths[widths.length - 1] ?? 1;
  switch (taper) {
    case 'needle':      return [...widths, tail * 0.35, 0];
    case 'symmetric':   return [0, head * 0.35, ...widths, tail * 0.35, 0];
    case 'wedge_start': return [0, head * 0.35, ...widths];
    case 'blunt':
    default:            return [...widths];
  }
}

// Drybrush fill: N offset polylines, each at a distance fraction t∈[-1,+1]
// across the bristle width. Random segment dropouts simulate split bristles.
// Each "skipped" vertex closes the current segment and starts a new one.
function drybrushFill(centerlinePts, widthsTaper, { drybrushCount, drybrushDropout, seed }) {
  if (centerlinePts.length < 2 || drybrushCount < 1) return [];
  const rng = prng(seed);
  const out = [];
  for (let i = 0; i < drybrushCount; i++) {
    // Bristle position: -1 (top) .. +1 (bottom). Single bristle = centerline.
    const t = drybrushCount === 1 ? 0 : ((i + 0.5) / drybrushCount) * 2 - 1;
    const offsetWidths = widthsTaper.map((w) => (t * w) / 2);
    const offsetLine = new Polyline(centerlinePts).offsets(offsetWidths).pts;

    let current = [];
    for (let j = 0; j < offsetLine.length; j++) {
      const drop = rng() < drybrushDropout;
      if (drop) {
        if (current.length > 1) out.push(current);
        current = [];
      } else {
        current.push(offsetLine[j]);
      }
    }
    if (current.length > 1) out.push(current);
  }
  return out;
}

// Hatch fill: traditional even-odd scanline through the closed polygon,
// at a tangent-perpendicular angle.
function hatchFill(polygon, centerlinePts, { hatchSpacing, seed }) {
  if (polygon.length < 3) return [];
  const n = centerlinePts.length;
  const i = Math.max(1, Math.floor(n / 2));
  const a = centerlinePts[i - 1] || centerlinePts[0];
  const b = centerlinePts[Math.min(i + 1, n - 1)];
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
  const segs = hatch(polygon, { spacing: hatchSpacing, angle });
  return segs.map(([p, q]) => [p, q]);
}

// Multi-pass: replicate every polyline with a small jittered offset for the
// "wet ink piling up" feel. Pass 0 has no jitter so the design is deterministic.
function multiPass(polylines, { passes, passJitter, seed }) {
  if (passes <= 1) return polylines;
  const rng = prng(seed + 0xBEEF);
  const out = [];
  for (let p = 0; p < passes; p++) {
    const dx = p === 0 ? 0 : (rng() - 0.5) * 2 * passJitter;
    const dy = p === 0 ? 0 : (rng() - 0.5) * 2 * passJitter;
    for (const pl of polylines) {
      out.push(pl.map(([x, y]) => [x + dx, y + dy]));
    }
  }
  return out;
}

// Connection thread between two strokes. Drawn as a thin tapered polygon
// outline (one polyline) — light enough to look like dragged ink.
function connectionThread(prevStroke, stroke) {
  if (!prevStroke || prevStroke.points.length < 2 || stroke.points.length < 2) return null;
  const a = prevStroke.points[prevStroke.points.length - 1];
  const b = stroke.points[0];
  const w = stroke.effects.connectWidth || 0.4;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const ctrl = [[a.x, a.y], [mx, my], [b.x, b.y]];
  const line = new Polyline(ctrl).augment().catmullSpline(20).pts;
  const poly = new Polyline(line).fancyCurve([0, w, w, 0]).pts;
  return [...poly, poly[0]];
}

// --- per-stroke render ----------------------------------------------------

// Render one stroke. Returns { centerline, polygon, polylines, connection }.
export function renderStroke(stroke, prevStroke) {
  if (!stroke || stroke.points.length < 2) {
    return { centerline: [], polygon: [], polylines: [], connection: null };
  }

  const ctrl = stroke.points.map((p) => [p.x, p.y]);
  const widths = stroke.points.map((p) => Math.max(0, +p.width || 0));

  const widthsTaper = applyEndTaper(widths, stroke.effects.endTaper);
  const centerline = new Polyline(ctrl).augment().catmullSpline(20).pts;
  const polygon = new Polyline(centerline).fancyCurve(widthsTaper).pts;

  let polylines;
  switch (stroke.effects.fillMethod) {
    case 'hatch':
      polylines = hatchFill(polygon, centerline, stroke.effects);
      break;
    case 'outline':
      polylines = [[...polygon, polygon[0]]];
      break;
    case 'drybrush':
    default:
      polylines = drybrushFill(centerline, widthsTaper, stroke.effects);
      // drybrush with count=1 and dropout=0 collapses to just the centerline,
      // which is fine for "thin trailing thread" look.
      if (polylines.length === 0) polylines = [[...polygon, polygon[0]]];
      break;
  }

  polylines = multiPass(polylines, stroke.effects);

  const connection = stroke.effects.connectToPrev ? connectionThread(prevStroke, stroke) : null;

  return { centerline, polygon, polylines, connection };
}

// Render all strokes and return a flat list aligned with state.strokes.
export function renderAll(state) {
  const out = [];
  for (let i = 0; i < state.strokes.length; i++) {
    out.push(renderStroke(state.strokes[i], i > 0 ? state.strokes[i - 1] : null));
  }
  return out;
}
