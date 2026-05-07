// Hatch a polygon with parallel pen strokes.
// Algorithm: rotate polygon so hatch axis aligns with x, scan horizontal lines
// at `spacing` intervals, find polygon-edge crossings (even-odd rule, handles
// concavities), connect crossings into segments, rotate segments back.
//
// `polygon` is an array of [x, y] vertices, treated as closed.

export function hatch(polygon, { spacing = 0.5, angle = 0 } = {}) {
  if (polygon.length < 3 || spacing <= 0) return [];

  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const rot   = (p) => [p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos];
  const unrot = (p) => [p[0] *  cos + p[1] * sin, -p[0] * sin + p[1] *  cos];

  const rotated = polygon.map(rot);

  let ymin =  Infinity, ymax = -Infinity;
  for (const [, y] of rotated) {
    if (y < ymin) ymin = y;
    if (y > ymax) ymax = y;
  }

  const segments = [];
  // Start a half-spacing in to avoid grazing the bbox edge.
  for (let y = ymin + spacing * 0.5; y < ymax; y += spacing) {
    const xs = [];
    for (let i = 0; i < rotated.length; i++) {
      const a = rotated[i];
      const b = rotated[(i + 1) % rotated.length];
      // Half-open vertical interval: include crossings at y_low, exclude at y_high.
      // Prevents counting a vertex twice when two edges meet exactly at the scanline.
      const yA = a[1], yB = b[1];
      if ((yA <= y && yB > y) || (yB <= y && yA > y)) {
        const t = (y - yA) / (yB - yA);
        xs.push(a[0] + t * (b[0] - a[0]));
      }
    }
    xs.sort((u, v) => u - v);
    // Even-odd: pair up crossings into in/out segments.
    for (let k = 0; k < xs.length - 1; k += 2) {
      const x0 = xs[k], x1 = xs[k + 1];
      if (x1 - x0 > 1e-6) {
        segments.push([unrot([x0, y]), unrot([x1, y])]);
      }
    }
  }

  return segments;
}

// Convenience: tangent angle of a polyline at its midpoint.
// Used so each radical stroke gets a hatch direction that follows its own tangent.
export function tangentAngleAtMid(polylinePts) {
  const n = polylinePts.length;
  if (n < 2) return 0;
  const i = Math.max(1, Math.floor(n / 2));
  const a = polylinePts[i - 1];
  const b = polylinePts[Math.min(i + 1, n - 1)];
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}
