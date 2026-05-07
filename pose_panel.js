// Left panel: pose visualization with draggable keypoints.
// SVG viewBox is fitted to the pose bbox + padding so the body fills the panel.
// Each keypoint is rendered as a circle; pointer-drag updates state.pose[name]
// directly (in pose-pixel space) and triggers onChange().

import { KEYPOINT_NAMES, SKELETON_EDGES } from './state.js';
import { bboxOf } from './render.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function renderPosePanel(container, state, { onChange, selectedKeypointNames }) {
  container.innerHTML = '';
  const pose = state.pose;
  const pts = KEYPOINT_NAMES.map((n) => [pose[n].x, pose[n].y]);
  const bb = bboxOf(pts);
  // Pad so handles aren't clipped at the edges.
  const padX = Math.max(40, bb.size[0] * 0.1);
  const padY = Math.max(40, bb.size[1] * 0.1);
  const vb = [bb.min[0] - padX, bb.min[1] - padY, bb.size[0] + 2 * padX, bb.size[1] + 2 * padY];

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', vb.join(' '));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.background = '#fafafa';
  svg.style.touchAction = 'none';
  container.appendChild(svg);

  // --- video frame outline (light, for context) ---
  if (state.videoSize) {
    const [vw, vh] = state.videoSize;
    const frame = document.createElementNS(SVG_NS, 'rect');
    frame.setAttribute('x', '0');
    frame.setAttribute('y', '0');
    frame.setAttribute('width', vw);
    frame.setAttribute('height', vh);
    frame.setAttribute('fill', 'none');
    frame.setAttribute('stroke', '#ddd');
    frame.setAttribute('stroke-width', Math.max(1, vb[2] / 600));
    svg.appendChild(frame);
  }

  // --- pose bbox overlay (the rect that gets remapped onto the radical) ---
  if (state.showBboxOverlay) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', bb.min[0]);
    rect.setAttribute('y', bb.min[1]);
    rect.setAttribute('width', bb.size[0]);
    rect.setAttribute('height', bb.size[1]);
    rect.setAttribute('fill', 'rgba(255,180,40,0.08)');
    rect.setAttribute('stroke', '#ff9d2e');
    rect.setAttribute('stroke-width', Math.max(1, vb[2] / 500));
    rect.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(rect);
  }

  // --- skeleton edges (refs kept so drag can update them in place) ---
  const edgesByKp = {}; // kpName → array of { line, end: 'a'|'b' }
  for (const [a, b] of SKELETON_EDGES) {
    const ka = pose[a], kb = pose[b];
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', ka.x); line.setAttribute('y1', ka.y);
    line.setAttribute('x2', kb.x); line.setAttribute('y2', kb.y);
    line.setAttribute('stroke', '#9ab');
    line.setAttribute('stroke-width', Math.max(1.5, vb[2] / 300));
    line.setAttribute('stroke-linecap', 'round');
    svg.appendChild(line);
    (edgesByKp[a] = edgesByKp[a] || []).push({ line, end: 'a' });
    (edgesByKp[b] = edgesByKp[b] || []).push({ line, end: 'b' });
  }

  // --- highlight chain edges feeding the selected stroke ---
  // Resolve chain in pose space; render as bold colored polyline.
  if (selectedKeypointNames && selectedKeypointNames.length > 1) {
    const path = document.createElementNS(SVG_NS, 'polyline');
    const polylinePts = selectedKeypointNames.map((entry) => {
      if (typeof entry === 'string' && entry.startsWith('mid:')) {
        const [a, b] = entry.slice(4).split(',');
        return [(pose[a].x + pose[b].x) / 2, (pose[a].y + pose[b].y) / 2];
      }
      const k = pose[entry];
      return [k.x, k.y];
    });
    path.setAttribute('points', polylinePts.map((p) => `${p[0]},${p[1]}`).join(' '));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#e0432a');
    path.setAttribute('stroke-width', Math.max(2.5, vb[2] / 200));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('opacity', '0.85');
    svg.appendChild(path);
  }

  // --- keypoint circles (draggable) ---
  const radius = Math.max(5, vb[2] / 120);
  const selectedSet = new Set(
    (selectedKeypointNames || []).filter((s) => typeof s === 'string' && !s.startsWith('mid:'))
      .concat((selectedKeypointNames || []).filter((s) => typeof s === 'string' && s.startsWith('mid:'))
        .flatMap((s) => s.slice(4).split(',')))
  );
  for (const name of KEYPOINT_NAMES) {
    const k = pose[name];
    const isSel = selectedSet.has(name);
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', k.x); c.setAttribute('cy', k.y);
    c.setAttribute('r', radius);
    c.setAttribute('fill', isSel ? '#e0432a' : '#1a73e8');
    c.setAttribute('fill-opacity', 0.4 + 0.6 * (k.conf || 0));
    c.setAttribute('stroke', '#222');
    c.setAttribute('stroke-width', Math.max(1, vb[2] / 600));
    c.setAttribute('cursor', 'grab');
    c.dataset.kpName = name;

    // Tooltip
    const t = document.createElementNS(SVG_NS, 'title');
    t.textContent = `${name}  conf=${(k.conf || 0).toFixed(2)}  (drag to move)`;
    c.appendChild(t);

    svg.appendChild(c);

    // Label
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', k.x + radius + 2);
    label.setAttribute('y', k.y - radius - 2);
    label.setAttribute('font-size', Math.max(10, vb[2] / 70));
    label.setAttribute('fill', '#666');
    label.setAttribute('pointer-events', 'none');
    label.textContent = name;
    svg.appendChild(label);

    // Drag: during pointermove just mutate state + move visuals in place.
    // No full rerender (would destroy `c` mid-drag and freeze the gesture).
    // onEnd triggers the full rerender once, after release.
    attachDrag(svg, c, ({ svgX, svgY }) => {
      pose[name].x = svgX;
      pose[name].y = svgY;
      c.setAttribute('cx', svgX);
      c.setAttribute('cy', svgY);
      label.setAttribute('x', svgX + radius + 2);
      label.setAttribute('y', svgY - radius - 2);
      // Update connected skeleton edges in place
      const edges = edgesByKp[name] || [];
      for (const { line, end } of edges) {
        line.setAttribute(end === 'a' ? 'x1' : 'x2', svgX);
        line.setAttribute(end === 'a' ? 'y1' : 'y2', svgY);
      }
    }, () => {
      onChange();
    });
  }
}

// Pointer-drag helper: converts client coords → SVG coords and calls back.
//   onMove({ svgX, svgY, event }) — fires on each pointermove during the drag.
//                                    The caller is expected to update state and
//                                    do *in-place* visual updates only — full
//                                    rerenders during drag are toxic because
//                                    they destroy the captured element.
//   onEnd()                       — fires once on pointerup. Caller does any
//                                    expensive rebuild (full rerender) here.
export function attachDrag(svg, el, onMove, onEnd) {
  let active = false;
  let moved = false;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    active = true;
    moved = false;
    el.setAttribute('cursor', 'grabbing');
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!active) return;
    moved = true;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const sp = pt.matrixTransform(ctm.inverse());
    onMove({ svgX: sp.x, svgY: sp.y, event: e });
  });
  const release = (e) => {
    if (!active) return;
    active = false;
    el.setAttribute('cursor', 'grab');
    try { el.releasePointerCapture(e.pointerId); } catch {}
    if (onEnd && moved) onEnd();
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
}
