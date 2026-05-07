// Mutable state for the manual editor.
//
// Mental model:
//   - The LEFT panel ("pose") is now a *visual reference only*. Drag keypoints
//     if you want, but no stroke is automatically driven by them — strokes are
//     designed by hand on the radical panel using the pen tool.
//   - The RIGHT panel ("radical") shows the makemeahanzi reference centerlines
//     in light gray as a guide. The user pen-tools their own strokes on top.
//   - Each stroke is a list of {x, y, width, conf} points in radical-mm space,
//     plus a small set of stroke-level "effects" that drive the gestural feel
//     (end taper, drybrush dropout, multi-pass, optional connection thread).

export const KEYPOINT_NAMES = [
  'nose', 'l_eye', 'r_eye', 'l_ear', 'r_ear',
  'l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist',
  'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle',
];

export const SKELETON_EDGES = [
  ['nose', 'l_eye'], ['nose', 'r_eye'], ['l_eye', 'l_ear'], ['r_eye', 'r_ear'],
  ['l_shoulder', 'r_shoulder'],
  ['l_shoulder', 'l_elbow'], ['l_elbow', 'l_wrist'],
  ['r_shoulder', 'r_elbow'], ['r_elbow', 'r_wrist'],
  ['l_shoulder', 'l_hip'], ['r_shoulder', 'r_hip'], ['l_hip', 'r_hip'],
  ['l_hip', 'l_knee'], ['l_knee', 'l_ankle'],
  ['r_hip', 'r_knee'], ['r_knee', 'r_ankle'],
];

// Per-radical stroke labels (used as scaffolding so stroke 1..N is named).
// `baseChain` keeps the body-chain hint for the optional "init from pose" button.
export const RADICAL_STROKE_TEMPLATES = {
  '亻': [
    { id: 's1', label: 'stroke 1 (slant top)',  baseChain: ['l_shoulder', 'l_elbow', 'l_wrist'] },
    { id: 's2', label: 'stroke 2 (vertical)',   baseChain: ['nose', 'mid:l_shoulder,r_shoulder', 'mid:l_hip,r_hip'] },
  ],
  '尹': [
    { id: 's1', label: 'stroke 1 (top arc)',          baseChain: ['r_shoulder', 'r_elbow', 'r_wrist'] },
    { id: 's2', label: 'stroke 2 (mid horizontal)',   baseChain: ['l_ear', 'nose', 'r_ear'] },
    { id: 's3', label: 'stroke 3 (lower horizontal)', baseChain: ['l_hip', 'mid:l_hip,r_hip', 'r_hip'] },
    { id: 's4', label: 'stroke 4 (descending)',
      baseChain: ['nose', 'mid:l_shoulder,r_shoulder', 'mid:l_hip,r_hip', 'mid:l_knee,r_knee', 'mid:l_ankle,r_ankle'] },
  ],
};

export function makeInitialState() {
  return {
    pose: emptyPose(),
    poseFilename: 'untitled',
    videoSize: [1752, 972],

    radicalData: null,
    radicalChoice: 1,
    selectedRadicalChar: null,    // which char from the breakdown is loaded

    typedChar: '',                // last character typed into the breakdown box
    breakdown: null,              // { root, levels: [[char,...]] } or null

    strokes: [],

    tool: 'pen',                 // 'pen' | 'select'
    selectedStrokeIdx: -1,
    selectedPointIdx: -1,        // index of currently-active point on selected stroke

    showReference: true,         // light-gray makemeahanzi guide on the radical panel
    showHandles: true,           // control-point handles on the radical panel
    showBboxOverlay: false,
    showPosePanel: true,         // toggle to hide the pose panel for max canvas

    defaultWidth: 2.5,
    penMm: 1.0,
  };
}

function emptyPose() {
  const p = {};
  for (const n of KEYPOINT_NAMES) p[n] = { x: 0, y: 0, conf: 1 };
  return p;
}

export function loadPoseFromRecord(state, rec) {
  const kps = rec.keypoints || {};
  for (const n of KEYPOINT_NAMES) {
    const k = kps[n];
    if (k) state.pose[n] = { x: +k.x, y: +k.y, conf: +k.conf };
  }
  if (rec.video_w && rec.video_h) state.videoSize = [+rec.video_w, +rec.video_h];
}

export function defaultEffects() {
  return {
    fillMethod:      'drybrush',  // 'drybrush' | 'hatch' | 'outline'
    endTaper:        'needle',    // 'needle' | 'blunt' | 'symmetric' | 'wedge_start'
    drybrushCount:   5,
    drybrushDropout: 0.18,
    hatchSpacing:    0.6,
    passes:          1,
    passJitter:      0.3,
    connectToPrev:   false,
    connectWidth:    0.5,
    seed:            42,
  };
}

// Build a generic stroke scaffold (one entry per reference stroke) when the
// radical is not in the hand-curated RADICAL_STROKE_TEMPLATES table. Used for
// arbitrary characters loaded via the hanzi-breakdown input.
function genericTemplatesForRadical(radical) {
  const n = (radical && radical.strokes) ? radical.strokes.length : 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ id: `s${i + 1}`, label: `stroke ${i + 1}`, baseChain: [] });
  }
  return out;
}

// Initialize the strokes array for the currently selected radical. All strokes
// start EMPTY — the user fills them with the pen tool. The number/labels of
// strokes match the radical's stroke count so the stroke list reads as a
// scaffold ("stroke 1, 2, 3, 4 for 尹").
export function initStrokesForRadical(state) {
  if (!state.radicalData) { state.strokes = []; return; }
  const radical = state.radicalData.radicals[state.radicalChoice];
  if (!radical) { state.strokes = []; state.selectedStrokeIdx = -1; return; }
  const tmpls = RADICAL_STROKE_TEMPLATES[radical.id] || genericTemplatesForRadical(radical);
  state.strokes = tmpls.map((t) => ({
    id: t.id,
    label: t.label,
    baseChain: t.baseChain || [],
    points: [],            // [{x, y, width, conf}, ...] in radical-mm space
    effects: defaultEffects(),
  }));
  state.selectedStrokeIdx = state.strokes.length > 0 ? 0 : -1;
  state.selectedPointIdx = -1;
}

// Append a brand-new (empty) stroke after the current ones.
export function addStroke(state, label = '') {
  state.strokes.push({
    id: 's' + (state.strokes.length + 1),
    label: label || `stroke ${state.strokes.length + 1}`,
    baseChain: [],
    points: [],
    effects: defaultEffects(),
  });
  state.selectedStrokeIdx = state.strokes.length - 1;
  state.selectedPointIdx = -1;
}

export function deleteStroke(state, idx) {
  state.strokes.splice(idx, 1);
  if (state.strokes.length === 0) {
    state.selectedStrokeIdx = -1;
  } else {
    state.selectedStrokeIdx = Math.min(idx, state.strokes.length - 1);
  }
  state.selectedPointIdx = -1;
}

export function clearStroke(state, idx) {
  if (!state.strokes[idx]) return;
  state.strokes[idx].points = [];
  state.selectedPointIdx = -1;
}

// Resolve a chain spec ("name" or "mid:a,b") against the current pose.
// Returns { pts: [[x,y],...], confs: [...] } in pose-pixel space.
export function resolveChainFromPose(pose, chainSpec) {
  const pts = [], confs = [];
  for (const item of chainSpec) {
    if (item.startsWith('mid:')) {
      const [a, b] = item.slice(4).split(',');
      const ka = pose[a], kb = pose[b];
      pts.push([(ka.x + kb.x) / 2, (ka.y + kb.y) / 2]);
      confs.push((ka.conf + kb.conf) / 2);
    } else {
      const k = pose[item];
      pts.push([k.x, k.y]);
      confs.push(k.conf);
    }
  }
  return { pts, confs };
}

// One-shot bootstrap: replace stroke[idx].points with the body chain template
// fitted into the radical region. Used by the "init from pose" button.
export function initStrokeFromPose(state, idx, xform, defaultWidth) {
  const stroke = state.strokes[idx];
  if (!stroke || !stroke.baseChain || !stroke.baseChain.length) return;
  const { pts, confs } = resolveChainFromPose(state.pose, stroke.baseChain);
  stroke.points = pts.map(([x, y], i) => {
    const [tx, ty] = xform([x, y]);
    return { x: tx, y: ty, width: defaultWidth, conf: confs[i] };
  });
}

// One-shot bootstrap: replace stroke[idx].points with the makemeahanzi median
// centerline for that stroke index, fitted into the radical region.
export function initStrokeFromReference(state, idx, refStrokes, defaultWidth) {
  const stroke = state.strokes[idx];
  if (!stroke) return;
  const ref = refStrokes && refStrokes[idx];
  if (!ref || ref.length < 2) return;
  stroke.points = ref.map(([x, y]) => ({ x, y, width: defaultWidth, conf: 1 }));
}
