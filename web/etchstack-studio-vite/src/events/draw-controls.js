/**
 * Layer draw/erase controls (D-29) — the ✏ Draw toggle in the tab-1 stage
 * bar plus the draw bar (tool, target layer, brush size, clear). While draw
 * mode is on, dragging on the composite canvas paints the selected layer's
 * mask: ink forces mask pixels on, erase forces them off (Alt or right
 * button also erases). Strokes write into `state.layerEdits`; the pipeline
 * re-slices + re-applies the edits so masks, coverage, the composite tint,
 * the sequence strip and the 3D terraces all update live.
 *
 * Pan is suppressed while drawing (events/canvas-viewport.js checks
 * state.drawMode); wheel zoom still works and the coordinate mapping uses
 * getBoundingClientRect, so painting stays accurate at any zoom/pan.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { mainCanvas } from '../render/main-canvas.js';
import { runPipeline } from '../core/pipeline.js';
import { clearLayerEdits, ensureLayerEdits } from '../passes/apply-layer-edits.js';

let stroke = null;        // { lastX, lastY } in canvas pixels
let lastRun = 0;          // ms timestamp of the last in-stroke pipeline run

/** Repopulate the draw-bar layer select (L1..LN); called on boot and after
 *  a layer-count change (events/layer-count-controls.js). */
export function syncDrawLayerSelect() {
  const sel = $('drawLayerSel');
  if (!sel) return;
  const prev = state.drawLayer;
  sel.innerHTML = '';
  state.layers.forEach((l, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `L${i + 1}`;
    sel.appendChild(o);
  });
  state.drawLayer = Math.min(Math.max(0, prev), state.layers.length - 1);
  sel.value = String(state.drawLayer);
}

function stamp(x, y, erase) {
  const l = state.drawLayer;
  ensureLayerEdits();
  const e = state.layerEdits[l];
  if (!e) return;
  const W = state.procWidth, H = state.procHeight;
  const r = state.drawBrush;
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(W - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(H - 1, Math.ceil(y + r));
  const v = erase ? 2 : 1;
  for (let py = y0; py <= y1; py++) {
    const dy = py - y;
    for (let px = x0; px <= x1; px++) {
      const dx = px - x;
      if (dx * dx + dy * dy <= r2) e[py * W + px] = v;
    }
  }
}

function toCanvas(e) {
  const r = mainCanvas.getBoundingClientRect();
  return [
    (e.clientX - r.left) / Math.max(1, r.width) * state.procWidth,
    (e.clientY - r.top) / Math.max(1, r.height) * state.procHeight
  ];
}

/** Live-ish refresh during a stroke: run immediately if the last run is
 *  older than 150 ms, otherwise schedule a trailing run. */
function strokeRefresh() {
  const now = performance.now();
  if (now - lastRun > 150) {
    lastRun = now;
    runPipeline(false);
  } else {
    clearTimeout(strokeRefresh._t);
    strokeRefresh._t = setTimeout(() => { lastRun = performance.now(); runPipeline(false); }, 150);
  }
}

export function setDrawMode(v) {
  state.drawMode = v;
  const bar = $('drawBar');
  if (bar) bar.hidden = !v;
  const btn = $('drawModeBtn');
  if (btn) {
    btn.classList.toggle('active', v);
    btn.setAttribute('aria-pressed', String(v));
  }
  $('canvasStage').classList.toggle('draw-mode', v);
  if (v) syncDrawLayerSelect();
}

export function initDrawControls() {
  const btn = $('drawModeBtn');
  if (!btn) return;
  btn.addEventListener('click', () => setDrawMode(!state.drawMode));

  // Tool segment (ink / erase)
  $('drawToolSeg').addEventListener('click', e => {
    const b = e.target.closest('[data-drawtool]');
    if (!b) return;
    state.drawTool = b.dataset.drawtool;
    document.querySelectorAll('#drawToolSeg button').forEach(x =>
      x.classList.toggle('active', x === b));
  });

  $('drawLayerSel').addEventListener('change', e => {
    state.drawLayer = Number(e.target.value);
  });

  const brush = $('drawBrush');
  brush.addEventListener('input', () => {
    state.drawBrush = Number(brush.value);
    $('drawBrushVal').textContent = brush.value;
  });

  $('drawClearEdits').addEventListener('click', () => {
    clearLayerEdits();
    runPipeline(true);
  });

  // --- Strokes on the composite canvas ---
  mainCanvas.addEventListener('contextmenu', e => {
    if (state.drawMode) e.preventDefault();
  });

  mainCanvas.addEventListener('pointerdown', e => {
    if (!state.drawMode || e.shiftKey) return;   // Shift stays the scrub gesture
    e.preventDefault();
    try { mainCanvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointers */ }
    const [x, y] = toCanvas(e);
    const erase = state.drawTool === 'erase' || e.button === 2 || e.altKey;
    stroke = { lastX: x, lastY: y };
    stamp(x, y, erase);
    strokeRefresh();
  });

  mainCanvas.addEventListener('pointermove', e => {
    if (!stroke) return;
    const [x, y] = toCanvas(e);
    const erase = state.drawTool === 'erase' || (e.buttons & 2) !== 0 || e.altKey;
    // Interpolate so fast drags leave a continuous stroke.
    const step = Math.max(1, state.drawBrush / 3);
    const dx = x - stroke.lastX, dy = y - stroke.lastY;
    const dist = Math.hypot(dx, dy);
    const n = Math.max(1, Math.ceil(dist / step));
    for (let k = 1; k <= n; k++) {
      stamp(stroke.lastX + (dx * k) / n, stroke.lastY + (dy * k) / n, erase);
    }
    stroke.lastX = x; stroke.lastY = y;
    strokeRefresh();
  });

  const endStroke = () => {
    if (!stroke) return;
    stroke = null;
    runPipeline(true);   // final pass: rebuild the stack (coverage labels)
  };
  mainCanvas.addEventListener('pointerup', endStroke);
  mainCanvas.addEventListener('pointercancel', endStroke);
}