# demo4_manual — manual pen-tool calligraphy editor

Direct-manipulation editor for designing wild-cursive (狂草) brushstrokes by hand, with the pose and the makemeahanzi reference visible as guides only. Output is an AxiDraw-ready SVG.

> Sibling to [`../demo3_javascript/`](../demo3_javascript/) (slider-driven pose-mapping demo). Same render math (Catmull-Rom centerline → fancyCurve polygon → bristled paths), but the input model is **manual point-by-point design**, not pose-driven mapping.

## Layout

```
+---------+-----------------+-----------------+
|         |                 |                 |
| params  |  pose panel     | radical canvas  |
| +       |  (reference)    | (pen tool here) |
| stroke  |                 |                 |
| list    |                 |                 |
| +       |                 |                 |
| effects |                 |                 |
+---------+-----------------+-----------------+
```

- **Pose panel (middle)** — purely a visual reference now. Draggable keypoints if you want to inspect the body's gesture, but no stroke is automatically driven by it. Hide via the "show pose panel" toggle.
- **Radical canvas (right)** — light-gray makemeahanzi guides + your manually drawn strokes. This is where you work.
- **Left column** — pen/select tool, stroke list, effects panel for the selected stroke.

## Workflow

1. **Pick a stroke** in the list (defaults to stroke 1).
2. **Pen tool** (`P` or click "pen [P]" in topbar). Click on the canvas to place control points one at a time. The curve appears once you have 2+ points.
3. **Switch to select** (`V`). Drag handles to refine position, scroll wheel on a handle to resize that point's width, shift-click to delete.
4. **Effects panel**: tune per-stroke fill (drybrush / hatch / outline), end taper, drybrush count + dropout, multi-pass, connection thread to previous stroke.
5. **Save SVG** — exports to your downloads folder, ready to plot.

## Stroke effects (the gestural feel knobs)

The defining moves for wild-cursive feel — each is per-stroke.

| Effect | What it does | Reference |
|---|---|---|
| **per-point width** | Each control point has its own width. Scroll wheel on a handle, `+`/`-` keys when point selected, or use the slider in the effects panel. Width interpolates linearly across the curve. | the single biggest visual lever |
| **end taper** | `needle` (出鋒, default) — sharp point at end. `symmetric` — both ends taper. `wedge_start` — sharp at start. `blunt` — no taper. | dominant in calligraphic strokes |
| **drybrush 飞白** | The default fill. Generates N parallel offset polylines from the centerline, then drops random segments. Tunable count + dropout + seed. | the split-bristle look |
| **hatch (solid)** | Traditional even-odd scanline fill, tangent-perpendicular. For solid black strokes. | demo3's default |
| **multi-pass** | Replicates the stroke 1–4× with small jitter, ink piles up. | "wet" feel |
| **connect to previous (牽絲)** | Adds a thin tapered polygon between the previous stroke's last point and this stroke's first point. Tunable width. | dragged-ink connections |
| **seed** | Randomness key. Same seed = same drybrush + jitter pattern across plots. | reproducible plotting |

## Bootstrap helpers (per-stroke buttons in the list)

Each stroke row has tiny buttons:

- **`ref`** — copies the makemeahanzi median centerline for this stroke index into your control points (with `defaultWidth`). Gives you the natural calligraphic curvature to refine.
- **`pose`** — copies the body chain template (e.g. `r_shoulder→r_elbow→r_wrist`) fitted via pose-bbox→target-rect. Body's gesture as a starting point.
- **`×`** — clears all points for this stroke.

Top bar has `+ add stroke` and `− delete selected` for adding more strokes than the radical defines (e.g. accent strokes).

## Keyboard

| Key | Action |
|---|---|
| `P` | pen tool |
| `V` | select tool |
| `+` / `-` | resize the selected point's width by 0.3 mm |
| `Esc` | deselect the active point |
| **Wheel on handle** | resize that point's width (×1 normal, ×3 with shift) |
| **Shift + click handle** | delete that point |

## Output format

- `<svg width="229mm" height="305mm" viewBox="0 0 229 305">` — 1 SVG unit = 1 mm.
- Each stroke is its own `<g id="...">` with one `<polyline>` per pen-down/up cycle.
- `<metadata>` block carries the design parameters as JSON (paper size, pen mm, full stroke list with points + effects), so the SVG is round-trippable.
- Filename: `{char}_{radical}_manual_pw{pen}_{ISO-timestamp}.svg`.

The AxiDraw notebook in [`../demo2plotter/`](../demo2plotter/) consumes this directly — it ignores `<metadata>`, plots paths in document order, treats every polyline as one pen-down sequence.

## Files

- [`state.js`](state.js) — pose state + per-stroke `{points: [{x,y,width,conf}], effects: {...}}` model
- [`render.js`](render.js) — pipeline: end taper → catmull-rom → fancyCurve → drybrush/hatch/outline → multi-pass → connection thread
- [`radical_panel.js`](radical_panel.js) — pen tool + drag + wheel-resize + shift-delete
- [`pose_panel.js`](pose_panel.js) — left panel (visual reference only)
- [`main.js`](main.js) — orchestration, effects panel UI, save SVG with metadata
- [`lib/`](lib/) — copies of bezmerizing, hatch, svg utilities (also in demo3)

## Running

```
cd demo4_manual && python3 -m http.server 8000
```

Open <http://localhost:8000/>. Default radical is 尹; switch to 亻 in the dropdown.
