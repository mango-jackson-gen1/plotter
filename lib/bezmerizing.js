// Minimal port of the bezmerizing subset used in the notebook.
// Same recipe as Python: Polyline -> augment() -> catmull_spline() -> to_polyline(n),
// plus offsets() (one-sided parallel curve) and fancyCurve() (two-sided closed polygon).

export function add(a, b)  { return [a[0] + b[0], a[1] + b[1]]; }
export function sub(a, b)  { return [a[0] - b[0], a[1] - b[1]]; }
export function mul(a, k)  { return [a[0] * k, a[1] * k]; }
export function dot(a, b)  { return a[0] * b[0] + a[1] * b[1]; }
export function len(a)     { return Math.hypot(a[0], a[1]); }
export function norm(a)    { const L = len(a) || 1; return [a[0] / L, a[1] / L]; }
export function perp(a)    { return [-a[1], a[0]]; } // 90° CCW

// --- Catmull-Rom-Centripetal through control points ---
// Same family as bezmerizing's catmull_spline(); alpha=0.5 is centripetal, the
// safest default (no cusps, minimal overshoot).
function catmullSegment(p0, p1, p2, p3, samples, alpha = 0.5) {
  const t = (pa, pb, ti) => {
    const d = len(sub(pa, pb));
    return ti + Math.pow(d || 1e-9, alpha);
  };
  const t0 = 0;
  const t1 = t(p1, p0, t0);
  const t2 = t(p2, p1, t1);
  const t3 = t(p3, p2, t2);
  const out = [];
  for (let i = 0; i < samples; i++) {
    const u = t1 + ((t2 - t1) * i) / samples;
    const A1 = add(mul(p0, (t1 - u) / (t1 - t0)), mul(p1, (u - t0) / (t1 - t0)));
    const A2 = add(mul(p1, (t2 - u) / (t2 - t1)), mul(p2, (u - t1) / (t2 - t1)));
    const A3 = add(mul(p2, (t3 - u) / (t3 - t2)), mul(p3, (u - t2) / (t3 - t2)));
    const B1 = add(mul(A1, (t2 - u) / (t2 - t0)), mul(A2, (u - t0) / (t2 - t0)));
    const B2 = add(mul(A2, (t3 - u) / (t3 - t1)), mul(A3, (u - t1) / (t3 - t1)));
    const C  = add(mul(B1, (t2 - u) / (t2 - t1)), mul(B2, (u - t1) / (t2 - t1)));
    out.push(C);
  }
  return out;
}

export class Polyline {
  constructor(pts) { this.pts = pts.map((p) => [p[0], p[1]]); }

  // Mirror endpoints so Catmull-Rom doesn't lose the first/last segment.
  augment() {
    const p = this.pts;
    if (p.length < 2) return this;
    const head = sub(mul(p[0], 2), p[1]);            // p[0] + (p[0] - p[1])
    const tail = sub(mul(p[p.length - 1], 2), p[p.length - 2]);
    return new Polyline([head, ...p, tail]);
  }

  // Catmull-Rom-Centripetal through every interior point. Returns a new Polyline.
  catmullSpline(samplesPerSegment = 20) {
    const p = this.pts;
    if (p.length < 4) {
      // Need 4 control points for a single CR segment; fall back to original if degenerate.
      return new Polyline(p);
    }
    const out = [p[1]];
    for (let i = 0; i < p.length - 3; i++) {
      const seg = catmullSegment(p[i], p[i + 1], p[i + 2], p[i + 3], samplesPerSegment);
      // skip the first sample of each segment (= seg[0] ≈ previous endpoint) except first
      out.push(...seg.slice(1));
    }
    out.push(p[p.length - 2]);
    return new Polyline(out);
  }

  // Tangent-normal offset: walk perpendicular to the tangent by interpolated `distances`.
  // Matches bezmerizing.Spline.offsets(distances, samples_per).
  offsets(distances) {
    const p = this.pts;
    const n = p.length;
    if (n < 2) return new Polyline(p);
    // Per-vertex tangent (averaged from neighbors), then perpendicular = normal.
    const out = [];
    for (let i = 0; i < n; i++) {
      const prev = i === 0 ? p[0] : p[i - 1];
      const next = i === n - 1 ? p[n - 1] : p[i + 1];
      const tan = norm(sub(next, prev));
      const nrm = perp(tan);
      const u = i / (n - 1);
      // Linear-interp distance across the polyline length (matches bezmerizing).
      const d = interp(distances, u);
      out.push(add(p[i], mul(nrm, d)));
    }
    return new Polyline(out);
  }

  // Closed polygon that follows the polyline with variable thickness on both sides.
  // `thicknesses` is sampled half-on-each-side so the polygon is centered on the polyline.
  fancyCurve(thicknesses) {
    const half = thicknesses.map((t) => t * 0.5);
    const left  = this.offsets(half).pts;
    const right = this.offsets(half.map((t) => -t)).pts;
    return new Polyline([...left, ...right.reverse()]);
  }

  // Bounding box [[xmin,ymin], [xmax,ymax]]
  bbox() {
    let xmin =  Infinity, ymin =  Infinity;
    let xmax = -Infinity, ymax = -Infinity;
    for (const [x, y] of this.pts) {
      if (x < xmin) xmin = x;
      if (y < ymin) ymin = y;
      if (x > xmax) xmax = x;
      if (y > ymax) ymax = y;
    }
    return [[xmin, ymin], [xmax, ymax]];
  }
}

// Linear interpolation across an array of values, parameter u in [0, 1].
export function interp(arr, u) {
  if (arr.length === 1) return arr[0];
  const x = u * (arr.length - 1);
  const i = Math.min(Math.floor(x), arr.length - 2);
  const f = x - i;
  return arr[i] * (1 - f) + arr[i + 1] * f;
}

// Bbox utilities used by the mapping step.
export function bboxOfPoints(pts) {
  let xmin =  Infinity, ymin =  Infinity;
  let xmax = -Infinity, ymax = -Infinity;
  for (const [x, y] of pts) {
    if (x < xmin) xmin = x;
    if (y < ymin) ymin = y;
    if (x > xmax) xmax = x;
    if (y > ymax) ymax = y;
  }
  return { min: [xmin, ymin], max: [xmax, ymax], size: [xmax - xmin, ymax - ymin] };
}
