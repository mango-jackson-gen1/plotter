// Pose-driven thickness profile — port of notebook cell 55.
// fancy_curve interpolates 5 control values along the polyline:
//   [taper_in, base_in, peak_at_joint, base_out, taper_out]
//
// peak_at_joint amplifies with how sharply the middle keypoint bends.
// End tapers scale with keypoint confidence (uncertain detections fade out).

export function bendThickness(p0, p1, p2, base, maxExtra) {
  const v1 = [p0[0] - p1[0], p0[1] - p1[1]];
  const v2 = [p2[0] - p1[0], p2[1] - p1[1]];
  const n1 = Math.hypot(v1[0], v1[1]);
  const n2 = Math.hypot(v2[0], v2[1]);
  if (n1 < 1e-6 || n2 < 1e-6) return base;
  const cosang = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)));
  const bendiness = (Math.PI - Math.acos(cosang)) / Math.PI; // 0=straight, 1=fully bent
  return base + bendiness * maxExtra;
}

export function thicknessProfile(chain, confs, { base, maxExtra, taper }) {
  const [p0, p1, p2] = chain;
  const [c0, c1, c2] = confs;
  const peak = bendThickness(p0, p1, p2, base, maxExtra) * c1;
  return [taper * c0, base * c0, peak, base * c2, taper * c2];
}

// Generalized profile for chains of arbitrary length.
// Pattern: end-tapers + base at endpoints + peak-at-each-interior-joint, where
// the peak amplifies with the bend angle at that joint. Length: chain.length + 2.
export function thicknessProfileN(chain, confs, { base, maxExtra, taper }) {
  const n = chain.length;
  if (n === 3) return thicknessProfile(chain, confs, { base, maxExtra, taper });

  const out = [taper * confs[0]];
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) {
      out.push(base * confs[i]);
    } else {
      const peak = bendThickness(chain[i - 1], chain[i], chain[i + 1], base, maxExtra) * confs[i];
      out.push(peak);
    }
  }
  out.push(taper * confs[n - 1]);
  return out;
}
