// Right panel — the radical canvas. Two interaction modes:
//
//   PEN tool     : click on empty canvas → append a new control point to the
//                  selected stroke at the click location.
//   SELECT tool  : drag handles, scroll-wheel adjusts width, shift-click deletes.
//
// Live drawing during drag uses in-place visual updates (handle + centerline
// preview) so the captured pointer never gets ripped out from under the user.
// Full hatched/drybrush rerender happens on pointerup.

import { renderAll, bboxOf } from './render.js';
import { attachDrag } from './pose_panel.js';
import { PAPER, drawableRegion } from './lib/svg.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// --- target rect for the radical (radical-mm bbox + makemeahanzi guides) --
export function targetRectForRadical(state) {
  const radical = state.radicalData.radicals[state.radicalChoice];
  const allRefPts = [];
  for (const pl of radical.strokes) for (const p of pl) allRefPts.push(p);
  const bb = bboxOf(allRefPts);
  const region = drawableRegion();
  const targetW = Math.min(region.w * 0.5, 90);
  const scale = targetW / bb.size[0];
  const targetH = bb.size[1] * scale;
  // For the original 伊 layout, place the left radical (亻) left-of-centre
  // and right radical (尹) at centre. For arbitrary characters loaded via
  // the breakdown UI, just centre — the canvas is the right pane already.
  const isOriginalDecomp = state.radicalData?.decomposition === '⿰亻尹';
  const offset = isOriginalDecomp && state.radicalChoice === 0 ? -30 : 0;
  const cx = region.x + region.w / 2 + offset;
  const cy = region.y + region.h / 2;
  const min = [cx - targetW / 2, cy - targetH / 2];
  const max = [cx + targetW / 2, cy + targetH / 2];
  const refXform = ([x, y]) => [
    (x - bb.min[0]) * scale + min[0],
    (y - bb.min[1]) * scale + min[1],
  ];
  const refStrokes = radical.strokes.map((pl) => pl.map(refXform));
  return { min, max, refStrokes, scale };
}

function eventToSvgCoords(svg, e) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return null;
  return pt.matrixTransform(ctm.inverse());
}

// Insert a click-projected new point on the active stroke (select-tool flow).
function insertPointOnStrokePath(stroke, clickX, clickY, defaultWidth) {
  if (stroke.points.length < 2) {
    stroke.points.push({ x: clickX, y: clickY, width: defaultWidth, conf: 1 });
    return stroke.points.length - 1;
  }
  let bestSeg = 0, bestT = 0, bestD = Infinity, bestPt = [clickX, clickY];
  for (let i = 0; i < stroke.points.length - 1; i++) {
    const a = stroke.points[i], b = stroke.points[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((clickX - a.x) * dx + (clickY - a.y) * dy) / len2));
    const px = a.x + t * dx, py = a.y + t * dy;
    const d2 = (clickX - px) ** 2 + (clickY - py) ** 2;
    if (d2 < bestD) { bestD = d2; bestSeg = i; bestT = t; bestPt = [px, py]; }
  }
  const w = (stroke.points[bestSeg].width + stroke.points[bestSeg + 1].width) / 2;
  const insertAt = bestSeg + 1;
  stroke.points.splice(insertAt, 0, { x: bestPt[0], y: bestPt[1], width: w, conf: 1 });
  return insertAt;
}

// --- main render ----------------------------------------------------------

export function renderRadicalPanel(container, state, callbacks) {
  container.innerHTML = '';
  if (!state.radicalData) return;

  const { min: tMin, max: tMax, refStrokes } = targetRectForRadical(state);
  const renderResult = renderAll(state);

  const padX = 20, padY = 20;
  const region = drawableRegion();
  const vbMin = [Math.max(0, tMin[0] - padX), Math.max(0, tMin[1] - padY)];
  const vbMax = [Math.min(PAPER.w, tMax[0] + padX), Math.min(PAPER.h, tMax[1] + padY)];
  const vb = [vbMin[0], vbMin[1], vbMax[0] - vbMin[0], vbMax[1] - vbMin[1]];

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', vb.join(' '));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.background = '#fff';
  svg.style.cursor = state.tool === 'pen' ? 'crosshair' : 'default';
  svg.style.touchAction = 'none';
  container.appendChild(svg);

  // Drawable region (faint, full page edge)
  const pageRect = document.createElementNS(SVG_NS, 'rect');
  pageRect.setAttribute('x', region.x); pageRect.setAttribute('y', region.y);
  pageRect.setAttribute('width', region.w); pageRect.setAttribute('height', region.h);
  pageRect.setAttribute('fill', 'none');
  pageRect.setAttribute('stroke', '#eee');
  pageRect.setAttribute('stroke-width', 0.4);
  svg.appendChild(pageRect);

  // makemeahanzi reference centerlines (light-gray guide)
  if (state.showReference) {
    for (const pl of refStrokes) {
      const path = document.createElementNS(SVG_NS, 'polyline');
      path.setAttribute('points', pl.map((p) => `${p[0]},${p[1]}`).join(' '));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', '#dde2e7');
      path.setAttribute('stroke-width', 0.7);
      path.setAttribute('stroke-linecap', 'round');
      svg.appendChild(path);
    }
  }

  // bbox overlay (off by default; the user said pose is just a reference)
  if (state.showBboxOverlay) {
    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', tMin[0]); r.setAttribute('y', tMin[1]);
    r.setAttribute('width', tMax[0] - tMin[0]); r.setAttribute('height', tMax[1] - tMin[1]);
    r.setAttribute('fill', 'rgba(255,180,40,0.05)');
    r.setAttribute('stroke', '#ff9d2e');
    r.setAttribute('stroke-width', 0.3);
    r.setAttribute('stroke-dasharray', '1.5 1');
    svg.appendChild(r);
  }

  // --- canvas-level click: pen tool ---------------------------------------
  // (attached on the SVG before stroke layers so handle/hit elements above it
  //  shadow it for their own click handlers via stopPropagation)
  svg.addEventListener('click', (e) => {
    if (state.tool !== 'pen') return;
    if (state.selectedStrokeIdx < 0) {
      callbacks.onMessage?.('select a stroke first (click a row in the stroke list)');
      return;
    }
    const sp = eventToSvgCoords(svg, e);
    if (!sp) return;
    const stroke = state.strokes[state.selectedStrokeIdx];
    stroke.points.push({ x: sp.x, y: sp.y, width: state.defaultWidth, conf: 1 });
    state.selectedPointIdx = stroke.points.length - 1;
    callbacks.onChange();
  });

  // --- per-stroke geometry + handles --------------------------------------
  state.strokes.forEach((stroke, idx) => {
    const r = renderResult[idx];
    const isSel = idx === state.selectedStrokeIdx;

    // Connection thread (if any) — draw before the stroke so the stroke
    // overlaps the thread end.
    if (r.connection) {
      const cn = document.createElementNS(SVG_NS, 'polyline');
      cn.setAttribute('points', r.connection.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(' '));
      cn.setAttribute('fill', 'none');
      cn.setAttribute('stroke', '#000');
      cn.setAttribute('stroke-width', state.penMm * 0.7);
      cn.setAttribute('stroke-linecap', 'round');
      cn.setAttribute('opacity', isSel ? 1 : 0.85);
      svg.appendChild(cn);
    }

    // Stroke fill polylines
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('id', `stroke_${idx}`);
    g.setAttribute('fill', 'none');
    g.setAttribute('stroke', '#000');
    g.setAttribute('stroke-width', state.penMm);
    g.setAttribute('stroke-linecap', 'round');
    g.setAttribute('stroke-linejoin', 'round');
    g.setAttribute('opacity', isSel ? 1 : 0.85);
    for (const path of r.polylines) {
      if (path.length < 2) continue;
      const el = document.createElementNS(SVG_NS, 'polyline');
      el.setAttribute('points', path.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(' '));
      g.appendChild(el);
    }
    svg.appendChild(g);

    // Selected stroke: faint polygon outline so you can see the shape
    if (isSel && r.polygon.length > 2) {
      const outline = document.createElementNS(SVG_NS, 'polyline');
      const closed = [...r.polygon, r.polygon[0]];
      outline.setAttribute('points', closed.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(' '));
      outline.setAttribute('fill', 'rgba(224,67,42,0.04)');
      outline.setAttribute('stroke', '#e0432a');
      outline.setAttribute('stroke-width', 0.25);
      outline.setAttribute('stroke-dasharray', '0.8 0.8');
      svg.appendChild(outline);
    }

    // Handles + centerline preview (only for selected stroke or showHandles=true)
    if (state.showHandles && stroke.points.length > 0) {
      // Dashed centerline through user's control points
      if (stroke.points.length > 1) {
        const ctrlLine = document.createElementNS(SVG_NS, 'polyline');
        ctrlLine.setAttribute('points', stroke.points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' '));
        ctrlLine.setAttribute('fill', 'none');
        ctrlLine.setAttribute('stroke', isSel ? '#e0432a' : '#7a8694');
        ctrlLine.setAttribute('stroke-width', isSel ? 0.4 : 0.25);
        ctrlLine.setAttribute('stroke-dasharray', '0.7 0.7');
        ctrlLine.setAttribute('opacity', isSel ? 0.9 : 0.4);
        ctrlLine.setAttribute('pointer-events', 'none');
        svg.appendChild(ctrlLine);
        // Refs for in-place drag updates
        var ctrlLineRef = ctrlLine;
      }

      stroke.points.forEach((p, j) => {
        const isPtSel = isSel && j === state.selectedPointIdx;
        // Visible handle: radius proportional to the point's width (clamped)
        const visR = Math.max(0.7, Math.min(p.width / 2, 4));
        const hitR = Math.max(2.4, visR + 1.5);

        const hitC = document.createElementNS(SVG_NS, 'circle');
        hitC.setAttribute('cx', p.x); hitC.setAttribute('cy', p.y);
        hitC.setAttribute('r', hitR);
        hitC.setAttribute('fill', 'rgba(0,0,0,0.001)');
        hitC.setAttribute('cursor', state.tool === 'pen' ? 'crosshair' : 'grab');

        const visC = document.createElementNS(SVG_NS, 'circle');
        visC.setAttribute('cx', p.x); visC.setAttribute('cy', p.y);
        visC.setAttribute('r', visR);
        visC.setAttribute('fill', isPtSel ? '#fff' : (isSel ? '#e0432a' : '#fff'));
        visC.setAttribute('stroke', isSel ? '#a0220a' : '#666');
        visC.setAttribute('stroke-width', isPtSel ? 0.6 : 0.35);
        visC.setAttribute('opacity', 0.9);
        visC.setAttribute('pointer-events', 'none');

        const title = document.createElementNS(SVG_NS, 'title');
        title.textContent =
          `${stroke.label} · point ${j + 1}/${stroke.points.length} · ` +
          `width ${p.width.toFixed(2)} mm` +
          ' (drag to move · wheel to resize · shift-click to delete)';
        hitC.appendChild(title);

        // --- drag (in-place visual update + onEnd full rerender) ---
        attachDrag(svg, hitC, ({ svgX, svgY, event }) => {
          if (event && event.shiftKey) return;
          p.x = svgX; p.y = svgY;
          state.selectedStrokeIdx = idx;
          state.selectedPointIdx = j;
          hitC.setAttribute('cx', svgX); hitC.setAttribute('cy', svgY);
          visC.setAttribute('cx', svgX); visC.setAttribute('cy', svgY);
          if (ctrlLineRef) {
            ctrlLineRef.setAttribute(
              'points',
              stroke.points.map((pp) => `${pp.x.toFixed(3)},${pp.y.toFixed(3)}`).join(' '),
            );
          }
        }, () => {
          callbacks.onChange();
        });

        // --- click: select; shift-click: delete; pen-mode click: insert here ---
        hitC.addEventListener('click', (e) => {
          e.stopPropagation();
          if (e.shiftKey) {
            stroke.points.splice(j, 1);
            state.selectedPointIdx = -1;
          } else {
            state.selectedStrokeIdx = idx;
            state.selectedPointIdx = j;
          }
          callbacks.onChange();
        });

        // --- mouse wheel: adjust width on hover ---
        hitC.addEventListener('wheel', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const step = e.shiftKey ? 1.0 : 0.3;
          const next = Math.max(0, p.width + (e.deltaY < 0 ? step : -step));
          p.width = +next.toFixed(3);
          state.selectedStrokeIdx = idx;
          state.selectedPointIdx = j;
          callbacks.onChange();
        }, { passive: false });

        svg.appendChild(hitC);
        svg.appendChild(visC);
      });
    }
  });
}
