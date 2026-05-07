// Orchestration: load data, render both panels, wire controls, save SVG.

import {
  makeInitialState, loadPoseFromRecord, initStrokesForRadical,
  KEYPOINT_NAMES,
  addStroke, deleteStroke, clearStroke,
  initStrokeFromPose, initStrokeFromReference, defaultEffects,
  resolveChainFromPose,
} from './state.js';
import { renderPosePanel } from './pose_panel.js';
import { renderRadicalPanel, targetRectForRadical } from './radical_panel.js';
import { renderAll, bboxOf } from './render.js';
import { buildSvg, downloadSvg, PAPER, drawableRegion } from './lib/svg.js';
import {
  loadDictionary, dictEntry, buildBreakdown, fetchCharacterStrokes, IDC_LABELS,
} from './hanzi.js';

const $ = (id) => document.getElementById(id);
const state = makeInitialState();

// --- data loading ---------------------------------------------------------

async function loadDefaultPose() {
  try {
    const text = await (await fetch('pose_data/yin_pose.json')).text();
    const data = JSON.parse(text);
    const records = Array.isArray(data) ? data : [data];
    loadPoseFromRecord(state, records[0]);
    state.poseFilename = 'yin_pose';
  } catch (e) { /* empty pose is fine */ }
}

async function loadRadicalData() {
  const text = await (await fetch('data/伊.json')).text();
  state.radicalData = JSON.parse(text);
  initStrokesForRadical(state);
}

// --- character breakdown + dynamic radical loading -----------------------

async function runBreakdown(char) {
  if (!char) return;
  setMessage(`loading dictionary…`);
  try {
    await loadDictionary();
  } catch (e) {
    setMessage(e.message);
    return;
  }
  const entry = dictEntry(char);
  if (!entry) {
    setMessage(`"${char}" not found in dictionary`);
    return;
  }
  state.typedChar = char;
  state.breakdown = buildBreakdown(char);
  setMessage(`broke down ${char} — click a card to load it`);
  rerender();
}

// Replace the radical reference with the strokes of the given character.
// The right canvas auto-fits via bbox, so any character drops in cleanly.
async function loadCharacterAsRadical(char) {
  setMessage(`loading strokes for ${char}…`);
  const { strokes } = await fetchCharacterStrokes(char);
  state.radicalData = {
    char: state.typedChar || char,
    radicals: [{ id: char, strokes, label: 'from breakdown' }],
  };
  state.radicalChoice = 0;
  state.selectedRadicalChar = char;
  initStrokesForRadical(state);
  setMessage(`${char} loaded — ${strokes.length} stroke${strokes.length === 1 ? '' : 's'}, ready to trace`);
  rerender();
}

async function ingestPoseFile(file) {
  const text = await file.text();
  const isCsv = /\.csv$/i.test(file.name) || (text.trim()[0] !== '{' && text.trim()[0] !== '[');
  const record = isCsv ? csvToPoseRecord(text) : firstRecord(JSON.parse(text));
  loadPoseFromRecord(state, record);
  state.poseFilename = file.name.replace(/\.(csv|json)$/i, '');
  rerender();
}

function firstRecord(data) {
  return Array.isArray(data) ? data[0] : data;
}

// Parse a pose-export CSV (one frame per row, columns `<kp>_x|_y|_conf`) and
// return the same { keypoints, video_w, video_h } record shape that
// loadPoseFromRecord expects. Uses just the first row — the manual editor
// only needs one pose at a time as a visual reference.
function csvToPoseRecord(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error('CSV has no data rows');
  const header = lines[0].split(',').map((s) => s.trim());
  const cells = lines[1].split(',');
  const get = (col) => {
    const i = header.indexOf(col);
    return i >= 0 ? cells[i] : undefined;
  };
  const keypoints = {};
  for (const n of KEYPOINT_NAMES) {
    keypoints[n] = {
      x:    parseFloat(get(`${n}_x`))    || 0,
      y:    parseFloat(get(`${n}_y`))    || 0,
      conf: parseFloat(get(`${n}_conf`)) || 0,
    };
  }
  return {
    keypoints,
    video_w: parseFloat(get('video_w')) || 0,
    video_h: parseFloat(get('video_h')) || 0,
  };
}

// --- pose-bbox transform (for "init from pose" button) ------------------

function poseToTargetXform() {
  const all = [];
  for (const k of Object.values(state.pose)) all.push([k.x, k.y]);
  const src = bboxOf(all);
  const { min, max } = targetRectForRadical(state);
  const dstSize = [max[0] - min[0], max[1] - min[1]];
  const scale = Math.min(
    src.size[0] > 0 ? dstSize[0] / src.size[0] : Infinity,
    src.size[1] > 0 ? dstSize[1] / src.size[1] : Infinity,
  );
  const padX = (dstSize[0] - src.size[0] * scale) / 2;
  const padY = (dstSize[1] - src.size[1] * scale) / 2;
  return ([x, y]) => [
    (x - src.min[0]) * scale + min[0] + padX,
    (y - src.min[1]) * scale + min[1] + padY,
  ];
}

// --- selection helpers ----------------------------------------------------

function selectedKeypointNamesForPose() {
  // In manual mode, the pose is reference-only — we still highlight a stroke's
  // baseChain on the pose panel when one is selected, so the user can imagine
  // what body part this stroke could anchor to.
  const stroke = state.strokes[state.selectedStrokeIdx];
  if (!stroke || !stroke.baseChain) return [];
  return stroke.baseChain;
}

// --- rendering ------------------------------------------------------------

function rerender() {
  renderPosePanel($('posePanel'), state, {
    onChange: rerender,
    selectedKeypointNames: selectedKeypointNamesForPose(),
  });
  renderRadicalPanel($('radicalPanel'), state, {
    onChange: rerender,
    onMessage: setMessage,
  });
  renderStrokeList();
  renderEffectsPanel();
  renderRadicalSelect();
  renderBreakdownPanel();
  renderStatus();
}

// Repopulate the radical <select> from whatever radicals state.radicalData has.
function renderRadicalSelect() {
  const sel = $('radicalChoice');
  if (!sel) return;
  const opts = (state.radicalData?.radicals || []).map((r, i) => {
    const label = r.label ? ` (${r.label})` : '';
    return `<option value="${i}" ${i === state.radicalChoice ? 'selected' : ''}>${r.id}${label}</option>`;
  }).join('');
  sel.innerHTML = opts || '<option disabled>no radicals</option>';
}

// Render the breakdown UI for the typed character. One row per breakdown
// level; each card is clickable and loads that component's strokes onto
// the radical canvas.
function renderBreakdownPanel() {
  const panel = $('breakdownPanel');
  if (!panel) return;
  const bd = state.breakdown;
  if (!bd) { panel.classList.add('empty'); panel.innerHTML = ''; return; }
  panel.classList.remove('empty');

  const entry = dictEntry(bd.root.char) || {};
  const py = (entry.pinyin || []).join(', ');
  const def = entry.definition || '';
  const idcLabel = bd.root.idc ? ` · ${bd.root.idc} ${IDC_LABELS[bd.root.idc] || ''}` : '';
  const selected = state.selectedRadicalChar;

  const levelsHtml = bd.levels.map((chars, i) => {
    if (!chars.length) return '';
    const cards = chars.map((c) => {
      const e = dictEntry(c) || {};
      const cpy = (e.pinyin || [])[0] || '';
      const isSel = c === selected;
      return `<div class="bd-card ${isSel ? 'selected' : ''}" data-bd-char="${escapeAttr(c)}" title="${escapeAttr(e.definition || '')}">
        <span class="ch">${escapeText(c)}</span>${cpy ? `<span class="py">${escapeText(cpy)}</span>` : ''}
      </div>`;
    }).join('');
    const tag = i === 0 ? 'whole' : `level ${i}`;
    return `<div class="bd-level"><span class="bd-level-tag">${tag}</span>${cards}</div>`;
  }).join('');

  panel.innerHTML = `
    <div class="bd-header">
      <span class="bd-title">breakdown</span>
      <span class="bd-char">${escapeText(bd.root.char)}</span>
      <span class="bd-meta">${escapeText(py)}${py && def ? ' · ' : ''}${escapeText(def)}${escapeText(idcLabel)}</span>
      <span class="bd-meta" style="margin-left:auto;">click any card → load it onto the right canvas</span>
    </div>
    <div class="bd-levels">${levelsHtml || '<div class="bd-meta">(atomic — no further breakdown)</div>'}</div>
  `;
  panel.querySelectorAll('[data-bd-char]').forEach((el) => {
    el.addEventListener('click', () => {
      const ch = el.getAttribute('data-bd-char');
      loadCharacterAsRadical(ch).catch((err) => setMessage(`load failed: ${err.message}`));
    });
  });
}

function escapeText(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s) {
  return escapeText(s).replace(/"/g, '&quot;');
}

function renderStrokeList() {
  const root = $('strokeList');
  root.innerHTML = '';
  state.strokes.forEach((s, i) => {
    const isSel = i === state.selectedStrokeIdx;
    const ptCount = s.points.length;
    const row = document.createElement('div');
    row.className = 'stroke-row' + (isSel ? ' selected' : '');
    row.innerHTML = `
      <span class="stroke-idx">${i + 1}</span>
      <div class="stroke-main">
        <span class="stroke-label">${s.label}</span>
        <span class="stroke-meta">
          <span class="stroke-pts">${ptCount} pt${ptCount === 1 ? '' : 's'}</span>
          <span class="stroke-fx">${s.effects.fillMethod} · ${s.effects.endTaper}</span>
        </span>
      </div>
      <div class="stroke-actions">
        <button class="mini" data-act="ref"   title="initialize from makemeahanzi median centerline">ref</button>
        <button class="mini" data-act="pose"  title="initialize from body chain hint">pose</button>
        <button class="mini" data-act="clear" title="clear all points">×</button>
      </div>
    `;
    row.addEventListener('click', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      state.selectedStrokeIdx = i;
      state.selectedPointIdx = -1;
      rerender();
    });
    row.querySelector('[data-act="ref"]').addEventListener('click', (e) => {
      e.stopPropagation();
      const { refStrokes } = targetRectForRadical(state);
      initStrokeFromReference(state, i, refStrokes, state.defaultWidth);
      state.selectedStrokeIdx = i;
      rerender();
    });
    row.querySelector('[data-act="pose"]').addEventListener('click', (e) => {
      e.stopPropagation();
      initStrokeFromPose(state, i, poseToTargetXform(), state.defaultWidth);
      state.selectedStrokeIdx = i;
      rerender();
    });
    row.querySelector('[data-act="clear"]').addEventListener('click', (e) => {
      e.stopPropagation();
      clearStroke(state, i);
      state.selectedStrokeIdx = i;
      rerender();
    });
    root.appendChild(row);
  });

  // Add / delete stroke buttons
  const addRow = document.createElement('div');
  addRow.className = 'stroke-row stroke-add-row';
  addRow.innerHTML = `<button class="full-btn" id="addStrokeBtn">+ add stroke</button>`;
  if (state.strokes.length > 0) {
    addRow.innerHTML += `<button class="full-btn danger" id="delStrokeBtn">− delete selected</button>`;
  }
  root.appendChild(addRow);
  $('addStrokeBtn').addEventListener('click', () => { addStroke(state); rerender(); });
  if ($('delStrokeBtn')) {
    $('delStrokeBtn').addEventListener('click', () => {
      if (state.selectedStrokeIdx < 0) return;
      deleteStroke(state, state.selectedStrokeIdx);
      rerender();
    });
  }
}

function renderEffectsPanel() {
  const root = $('effectsPanel');
  const stroke = state.strokes[state.selectedStrokeIdx];
  if (!stroke) {
    root.innerHTML = `<div class="no-sel">select a stroke to edit its effects</div>`;
    return;
  }
  const fx = stroke.effects;
  const sel = state.selectedPointIdx;
  const ptInfo = sel >= 0 && stroke.points[sel]
    ? `<div class="row pt-info">point ${sel + 1}/${stroke.points.length} · width <span class="val">${stroke.points[sel].width.toFixed(2)}</span> mm
        <input type="range" id="ptWidth" min="0" max="20" step="0.1" value="${stroke.points[sel].width}">
       </div>`
    : `<div class="row pt-info dim">no point selected (click a handle)</div>`;
  root.innerHTML = `
    <div class="group-title">selected stroke · ${stroke.label}</div>
    ${ptInfo}
    <div class="row"><label>fill method
      <select id="fxFillMethod">
        <option value="drybrush" ${fx.fillMethod === 'drybrush' ? 'selected' : ''}>drybrush 飞白</option>
        <option value="hatch"    ${fx.fillMethod === 'hatch'    ? 'selected' : ''}>hatch (solid)</option>
        <option value="outline"  ${fx.fillMethod === 'outline'  ? 'selected' : ''}>outline only</option>
      </select>
    </label></div>
    <div class="row"><label>end taper
      <select id="fxEndTaper">
        <option value="needle"      ${fx.endTaper === 'needle'      ? 'selected' : ''}>needle (出鋒)</option>
        <option value="symmetric"   ${fx.endTaper === 'symmetric'   ? 'selected' : ''}>both ends taper</option>
        <option value="wedge_start" ${fx.endTaper === 'wedge_start' ? 'selected' : ''}>start tapered, end blunt</option>
        <option value="blunt"       ${fx.endTaper === 'blunt'       ? 'selected' : ''}>blunt (no taper)</option>
      </select>
    </label></div>
    <div class="row"><label>drybrush count <span class="val" id="fxDryCountVal">${fx.drybrushCount}</span>
      <input type="range" id="fxDryCount" min="1" max="12" step="1" value="${fx.drybrushCount}"></label></div>
    <div class="row"><label>drybrush dropout <span class="val" id="fxDryDropoutVal">${fx.drybrushDropout.toFixed(2)}</span>
      <input type="range" id="fxDryDropout" min="0" max="0.6" step="0.01" value="${fx.drybrushDropout}"></label></div>
    <div class="row"><label>passes <span class="val" id="fxPassesVal">${fx.passes}</span>
      <input type="range" id="fxPasses" min="1" max="4" step="1" value="${fx.passes}"></label></div>
    <div class="row"><label>pass jitter (mm) <span class="val" id="fxPassJitterVal">${fx.passJitter.toFixed(2)}</span>
      <input type="range" id="fxPassJitter" min="0" max="1.5" step="0.05" value="${fx.passJitter}"></label></div>
    <div class="row"><label>seed
      <input type="number" id="fxSeed" value="${fx.seed}" min="0" max="999999">
    </label></div>
    ${state.selectedStrokeIdx > 0 ? `
    <div class="row"><label><input type="checkbox" id="fxConnect" ${fx.connectToPrev ? 'checked' : ''}> connect to previous stroke (牽絲)</label></div>
    <div class="row"><label>connect width (mm) <span class="val" id="fxConnectWidthVal">${fx.connectWidth.toFixed(2)}</span>
      <input type="range" id="fxConnectWidth" min="0.1" max="2" step="0.05" value="${fx.connectWidth}"></label></div>
    ` : ''}
  `;

  // Wire up
  if (sel >= 0 && stroke.points[sel]) {
    $('ptWidth').addEventListener('input', (e) => {
      stroke.points[sel].width = +e.target.value;
      rerender();
    });
  }
  $('fxFillMethod').addEventListener('change', (e) => { fx.fillMethod = e.target.value; rerender(); });
  $('fxEndTaper').addEventListener('change',   (e) => { fx.endTaper   = e.target.value; rerender(); });
  bindRange('fxDryCount',     'fxDryCountVal',    (v) => { fx.drybrushCount   = +v; }, (v) => v);
  bindRange('fxDryDropout',   'fxDryDropoutVal',  (v) => { fx.drybrushDropout = +v; }, (v) => Number(v).toFixed(2));
  bindRange('fxPasses',       'fxPassesVal',      (v) => { fx.passes          = +v; }, (v) => v);
  bindRange('fxPassJitter',   'fxPassJitterVal',  (v) => { fx.passJitter      = +v; }, (v) => Number(v).toFixed(2));
  $('fxSeed').addEventListener('input', (e) => { fx.seed = +e.target.value; rerender(); });
  if ($('fxConnect')) {
    $('fxConnect').addEventListener('change', (e) => { fx.connectToPrev = e.target.checked; rerender(); });
    bindRange('fxConnectWidth', 'fxConnectWidthVal', (v) => { fx.connectWidth = +v; }, (v) => Number(v).toFixed(2));
  }
}

function bindRange(id, valId, set, fmt) {
  $(id).addEventListener('input', (e) => {
    set(e.target.value);
    if ($(valId)) $(valId).textContent = fmt(e.target.value);
    rerender();
  });
}

function setMessage(msg) {
  const el = $('status');
  el.textContent = msg;
  setTimeout(renderStatus, 2400);
}

function renderStatus() {
  const stroke = state.strokes[state.selectedStrokeIdx];
  const radical = state.radicalData?.radicals[state.radicalChoice]?.id || '?';
  const total = state.strokes.reduce((n, s) => n + s.points.length, 0);
  $('status').textContent =
    `tool: ${state.tool} · radical: ${radical} · ${state.strokes.length} strokes · ${total} pts total · ` +
    (stroke ? `selected: ${stroke.label} (${stroke.points.length} pts)` : 'no stroke selected') +
    ` · pen ${state.penMm} mm · default width ${state.defaultWidth} mm`;
}

// --- save SVG with metadata ----------------------------------------------

function exportFilename() {
  const r = state.radicalData?.radicals[state.radicalChoice]?.id || 'radical';
  const pen = state.penMm.toFixed(2).replace('.', 'p');
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `${state.radicalData.char}_${r}_manual_pw${pen}_${ts}.svg`;
}

function strokeMetadata() {
  return state.strokes.map((s) => ({
    id: s.id, label: s.label,
    nPoints: s.points.length,
    points: s.points.map((p) => ({ x: +p.x.toFixed(3), y: +p.y.toFixed(3), width: +p.width.toFixed(3) })),
    effects: { ...s.effects },
  }));
}

function onSave() {
  const renderResult = renderAll(state);
  const groups = renderResult.map((r, i) => {
    const lines = [...r.polylines];
    if (r.connection) lines.unshift(r.connection);
    return { name: `${state.strokes[i].id}_${state.strokes[i].effects.fillMethod}`, paths: lines };
  });
  const meta = {
    char: state.radicalData.char,
    radical: state.radicalData.radicals[state.radicalChoice].id,
    paperMm: { w: PAPER.w, h: PAPER.h },
    penMm: state.penMm,
    strokes: strokeMetadata(),
  };
  const svg = buildSvg(groups, {
    penMm: state.penMm,
    title: `${meta.char} — ${meta.radical} (manual)`,
  });
  // Inject a <metadata> block carrying the design parameters so the SVG is
  // self-describing and round-trippable. AxiDraw ignores it.
  const metaBlock = `<metadata>${escapeXml(JSON.stringify(meta))}</metadata>`;
  const withMeta = svg.replace(/<svg([^>]*)>/, `<svg$1>\n${metaBlock}`);
  downloadSvg(withMeta, exportFilename());
}

function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

// --- UI wiring ------------------------------------------------------------

function bindControls() {
  $('penMm').addEventListener('input', (e) => { state.penMm = +e.target.value; $('penMmVal').textContent = e.target.value; rerender(); });
  $('defaultWidth').addEventListener('input', (e) => { state.defaultWidth = +e.target.value; $('defaultWidthVal').textContent = e.target.value; rerender(); });

  $('showRef').addEventListener('change',     (e) => { state.showReference = e.target.checked; rerender(); });
  $('showHandles').addEventListener('change', (e) => { state.showHandles   = e.target.checked; rerender(); });
  $('showPosePanel').addEventListener('change', (e) => {
    state.showPosePanel = e.target.checked;
    document.body.classList.toggle('hide-pose', !state.showPosePanel);
    rerender();
  });

  $('radicalChoice').addEventListener('change', (e) => {
    state.radicalChoice = +e.target.value;
    const r = state.radicalData?.radicals[state.radicalChoice];
    state.selectedRadicalChar = r ? r.id : null;
    initStrokesForRadical(state);
    rerender();
  });

  $('breakBtn').addEventListener('click', () => {
    const v = $('charInput').value.trim();
    if (v) runBreakdown(v[0]);
  });
  $('charInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const v = e.target.value.trim();
      if (v) runBreakdown(v[0]);
    }
  });

  $('poseFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) await ingestPoseFile(file);
  });

  // Tool toggle
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tool = btn.dataset.tool;
      document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b === btn));
      rerender();
    });
  });
  document.querySelector(`[data-tool="${state.tool}"]`)?.classList.add('active');

  $('save').addEventListener('click', onSave);

  // Keyboard: P=pen, V=select, esc=deselect point, +/- adjust active point width
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'p' || e.key === 'P') { state.tool = 'pen';    rerender(); }
    if (e.key === 'v' || e.key === 'V') { state.tool = 'select'; rerender(); }
    if (e.key === 'Escape') { state.selectedPointIdx = -1; rerender(); }
    if ((e.key === '+' || e.key === '=') && state.selectedStrokeIdx >= 0 && state.selectedPointIdx >= 0) {
      state.strokes[state.selectedStrokeIdx].points[state.selectedPointIdx].width += 0.3;
      rerender();
    }
    if (e.key === '-' && state.selectedStrokeIdx >= 0 && state.selectedPointIdx >= 0) {
      const p = state.strokes[state.selectedStrokeIdx].points[state.selectedPointIdx];
      p.width = Math.max(0, p.width - 0.3);
      rerender();
    }
  });
}

// --- boot -----------------------------------------------------------------

async function boot() {
  bindControls();
  await Promise.all([loadDefaultPose(), loadRadicalData()]);
  rerender();
}

boot().catch((err) => {
  $('status').textContent = `error: ${err.message}`;
  console.error(err);
});
