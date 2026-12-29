/**
 * Etch-simulator wiring (D-23, D-24) — tab 3 is now an etch bench: the 2D
 * plate and the 3D hold sit side by side in a horizontally resizable split
 * (drag the grip; double-click it to reset 50/50). This module owns:
 *   - the floating drawing toolbar on the plate (Burn / Scratch / Paint tool
 *     buttons, brush size, paint colour, and the volt/amp meters while Burn
 *     is armed), with B/S/P and [ ] keyboard shortcuts;
 *   - pointer painting on #simCanvas, interpolated along fast drags;
 *   - the sidebar card: stencil picker + hatch preview, auto-scratch,
 *     print-composite, clear-plate;
 *   - the live 3D sync: every stroke (and button action) schedules a
 *     debounced `rebuild3D({ reframe: false })` so the 3D pane shows the
 *     hand-etched plate growing in real time without stealing the camera;
 *   - the split-grip drag itself.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { showToast } from '../ui/toast.js';
import { onSourceImageChange } from '../core/image-events.js';
import { rebuild3D, is3DReady } from '../three/view3d.js';
import {
  ensureSimBuffers, renderSim, renderHatch,
  burnAt, scratchAt, paintAt, autoScratchHatch, paintPass, etchPass,
  printComposite, resetSimPlate
} from '../sim/etch-sim.js';
import { pushHistory, resetHistory, initSimHistory } from '../sim/history.js';

/* Live 3D sync — debounced so a continuous drag rebuilds once, 160 ms after
   the last bite; the camera is never re-framed mid-etch (reframe: false).
   D-35: every design source syncs — the plate's etch field overlays the
   relief as a sink on top of depth/ultra sources, so burning on the plate
   grows the 3D etch in real time whatever the source is. */
let syncTimer = 0;
function queue3DSync() {
  if (!is3DReady()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (is3DReady()) rebuild3D({ reframe: false });
  }, 160);
}

export function initSimControls() {
  const cv = $('simCanvas');
  if (!cv) return; // panel markup absent

  /* ---------- floating toolbar: tools ---------- */
  const toolBtns = Array.from(document.querySelectorAll('.sim-tool'));
  const meters = $('simMeters');
  const colorGroup = $('simColorGroup');
  const badge = $('simToolBadge');

  const refreshTool = () => {
    const t = state.sim.tool;
    toolBtns.forEach(b => b.classList.toggle('active', b.dataset.tool === t));
    if (badge) badge.textContent = t;
    if (meters) meters.hidden = t !== 'burn';        // volt/amp meters: burn only
    if (colorGroup) colorGroup.hidden = t !== 'paint'; // colour swatch: paint only
    renderSim(); // the hatch tint only shows while the scratch tool is armed
  };
  const setTool = t => { state.sim.tool = t; refreshTool(); };
  toolBtns.forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));

  /* ---------- toolbar: brush size + paint colour ---------- */
  const brush = $('simBrush');
  const brushVal = $('simBrushVal');
  const refreshBrush = () => {
    state.sim.brushSize = Number(brush.value);
    if (brushVal) brushVal.textContent = brush.value;
  };
  brush.addEventListener('input', refreshBrush);

  const color = $('simColor');
  color.addEventListener('input', () => { state.sim.paintColor = color.value; });

  /* ---------- toolbar: volt / amp meters (burn) ---------- */
  const volt = $('simVolt'), amp = $('simAmp');
  const refreshMeters = () => {
    state.sim.volts = Number(volt.value);
    state.sim.amps = Number(amp.value);
    $('simVoltVal').textContent = `${state.sim.volts} V`;
    $('simAmpVal').textContent = `${state.sim.amps.toFixed(1)} A`;
    const watts = state.sim.volts * state.sim.amps;
    $('simWattVal').textContent = `${watts.toFixed(0)} W`;
    $('simPowerBar').style.width = `${Math.min(100, (watts / 300) * 100)}%`;
  };
  volt.addEventListener('input', refreshMeters);
  amp.addEventListener('input', refreshMeters);

  /* ---------- keyboard shortcuts (bench visible, never while typing) ---------- */
  document.addEventListener('keydown', e => {
    const tab1 = $('view-etch');   // D-32: the bench lives in tab 1 now
    if (!tab1 || !tab1.classList.contains('active')) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    const k = e.key.toLowerCase();
    if (k === 'b') setTool('burn');
    else if (k === 's') setTool('scratch');
    else if (k === 'p') setTool('paint');
    else if (k === '[' || k === ']') {
      const d = k === ']' ? 4 : -4;
      brush.value = String(Math.max(6, Math.min(80, state.sim.brushSize + d)));
      refreshBrush();
    } else return;
    e.preventDefault();
  });

  /* ---------- sidebar: stencil picker (tab-1 passes) ---------- */
  const stencilSel = $('simStencil');
  const refreshStencil = () => {
    const N = state.layers.length;
    if (state.sim.stencil > N - 1) state.sim.stencil = 0;
    stencilSel.innerHTML = state.layers.map((l, i) =>
      `<option value="${i}"${i === state.sim.stencil ? ' selected' : ''}>PASS ${String(i + 1).padStart(2, '0')} · ${l.color}</option>`
    ).join('');
    stencilSel.value = String(state.sim.stencil);
  };
  // the layer count can change in tab 1 at any time — reconcile lazily so the
  // list is always right when the user actually reaches for it
  stencilSel.addEventListener('focus', refreshStencil);
  stencilSel.addEventListener('change', e => {
    state.sim.stencil = Number(e.target.value);
    renderHatch();
    renderSim();
  });

  /* ---------- D-39: hatch preview show/hide ---------- */
  const hatchToggle = $('simHatchToggle');
  if (hatchToggle) {
    const refreshHatchToggle = () => {
      const cv = $('simHatchCanvas');
      if (cv) cv.hidden = !state.sim.hatchVisible;
      hatchToggle.textContent = state.sim.hatchVisible ? '👁' : '—';
      hatchToggle.classList.toggle('off', !state.sim.hatchVisible);
      hatchToggle.title = state.sim.hatchVisible ? 'Hide the hatch preview' : 'Show the hatch preview';
    };
    hatchToggle.addEventListener('click', () => {
      state.sim.hatchVisible = !state.sim.hatchVisible;
      refreshHatchToggle();
      if (state.sim.hatchVisible) renderHatch();
    });
    refreshHatchToggle();
  }

  /* ---------- sidebar: action buttons ---------- */
  $('simAutoScratch').addEventListener('click', () => {
    if (autoScratchHatch()) {
      showToast(`PASS ${String(state.sim.stencil + 1).padStart(2, '0')} hatch scratched away — metal exposed.`);
      pushHistory(`Scratch PASS ${String(state.sim.stencil + 1).padStart(2, '0')} hatch`);
      queue3DSync();
    }
  });
  $('simPrint').addEventListener('click', () => {
    const ok = printComposite();
    showToast(ok ? 'Composite printed onto the plate.' : 'Nothing to print — run the pipeline in Tab 1 first.');
    if (ok) { pushHistory('Print composite onto plate'); queue3DSync(); }
  });
  $('simClear').addEventListener('click', () => {
    resetSimPlate();
    showToast('Plate cleared — fresh white resist.');
    pushHistory('Clear plate');
    queue3DSync();
  });

  /* ---------- auto steps (D-26): menu runs one step on the selected pass,
     the button sequences the whole image pass by pass ---------- */
  const autoMenu = $('simAutoMenu');
  const autoAll = $('simAutoAll');
  const autoStatus = $('simAutoStatus');
  const setAutoStatus = t => { if (autoStatus) autoStatus.textContent = t; };
  let autoBusy = false;

  const STEP_LABEL = { paint: 'PAINT', scratch: 'SCRATCH', etch: 'ETCH' };
  const runStep = action => {
    if (action === 'paint') return paintPass(state.sim.stencil);
    if (action === 'scratch') return autoScratchHatch();
    return etchPass(state.sim.stencil);
  };

  autoMenu.addEventListener('change', () => {
    const v = autoMenu.value;
    autoMenu.value = '';
    if (!v) return;
    if (autoBusy) { showToast('Whole-image run in progress…'); return; }
    const ok = runStep(v);
    setAutoStatus(`PASS ${String(state.sim.stencil + 1).padStart(2, '0')} · ${STEP_LABEL[v]} — ${ok ? 'done' : 'nothing to do yet'}`);
    if (ok) { pushHistory(`Auto ${STEP_LABEL[v]} — PASS ${String(state.sim.stencil + 1).padStart(2, '0')}`); queue3DSync(); }
  });

  autoAll.addEventListener('click', async () => {
    if (autoBusy) return;
    autoBusy = true;
    autoAll.disabled = true;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    try {
      printComposite();
      setAutoStatus('PRINT — composite onto plate');
      await wait(380);
      const N = state.layers.length;
      // D-35: burn each layer one by one, PASS 01 (deepest) first, each pass's
      // ink on its own band over the previous — and sync the 3D after every
      // step so the depth relief grows live while the sequence runs.
      for (let i = 0; i < N; i++) {
        state.sim.stencil = i;
        refreshStencil();
        renderHatch();
        for (const action of ['paint', 'etch']) {
          setAutoStatus(`PASS ${String(i + 1).padStart(2, '0')} · ${STEP_LABEL[action]}`);
          runStep(action);
          queue3DSync();
          await wait(320);
        }
      }
      setAutoStatus(`WHOLE IMAGE done — ${N} passes etched layer by layer`);
      showToast('Whole image etched — check the 2D plate and the 3D relief.');
      pushHistory('Whole image run');
    } finally {
      autoBusy = false;
      autoAll.disabled = false;
      queue3DSync();
    }
  });

  /* ---------- pointer painting ---------- */
  const toCanvas = e => {
    const r = cv.getBoundingClientRect();
    return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)];
  };
  const applyTool = (x, y) => {
    if (state.sim.tool === 'burn') burnAt(x, y);
    else if (state.sim.tool === 'scratch') scratchAt(x, y);
    else paintAt(x, y);
  };
  let down = false, lastPt = null, strokeTool = 'burn';
  const STROKE_LABEL = { burn: 'Burn stroke', scratch: 'Scratch stroke', paint: 'Paint stroke' };
  cv.addEventListener('pointerdown', e => {
    down = true;
    strokeTool = state.sim.tool;
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* synthetic/edge pointer */ }
    refreshStencil(); // layer count may have changed since the last reconcile
    lastPt = toCanvas(e);
    applyTool(lastPt[0], lastPt[1]);
    queue3DSync();
    e.preventDefault();
  });
  cv.addEventListener('pointermove', e => {
    if (!down) return;
    const [x, y] = toCanvas(e);
    const [px, py] = lastPt;
    const dist = Math.hypot(x - px, y - py);
    const steps = Math.max(1, Math.floor(dist / (state.sim.brushSize / 2))); // no gaps on fast drags
    for (let i = 1; i <= steps; i++) {
      applyTool(px + (x - px) * i / steps, py + (y - py) * i / steps);
    }
    lastPt = [x, y];
    queue3DSync();
  });
  const endDrag = () => {
    if (!down) return;
    down = false;
    lastPt = null;
    pushHistory(STROKE_LABEL[strokeTool] || 'Edit');   // one history point per stroke (D-31)
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);

  /* ---------- horizontal split grip (stencil | etch, D-40) ---------- */
  const grip = $('stageGrip'), stagePane = $('canvasStage'), split = $('canvasSplit');
  if (grip && stagePane && split) {
    let dragging = false;
    const applySplit = pct => {
      state.sim.splitPct = pct;
      stagePane.style.width = pct + '%';
    };
    applySplit(state.sim.splitPct); // honour the stored split on load
    grip.addEventListener('pointerdown', e => {
      dragging = true;
      try { grip.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ }
      grip.classList.add('active');
      e.preventDefault();
    });
    grip.addEventListener('pointermove', e => {
      if (!dragging) return;
      const r = split.getBoundingClientRect();
      applySplit(Math.max(15, Math.min(85, ((e.clientX - r.left) / r.width) * 100)));
    });
    const endGrip = () => { dragging = false; grip.classList.remove('active'); };
    grip.addEventListener('pointerup', endGrip);
    grip.addEventListener('pointercancel', endGrip);
    grip.addEventListener('dblclick', () => applySplit(50));
  }

  /* ---------- source-image changes reallocate the plate ---------- */
  onSourceImageChange(() => {
    const fresh = ensureSimBuffers();
    if (fresh) resetHistory('New source — fresh plate');
    renderSim();
    renderHatch();
    queue3DSync();
  });

  refreshTool();
  refreshBrush();
  refreshMeters();
  refreshStencil();
  ensureSimBuffers();
  renderSim();
  renderHatch();
  initSimHistory();
  resetHistory('Plate ready');

  // the first pipeline run (masks) lands after init — make sure the hatch
  // preview catches up even if the user never touches the plate (bounded)
  let tries = 0;
  const catchUp = () => {
    renderHatch();
    if (!state.layerMasks.length && tries++ < 10) setTimeout(catchUp, 400);
  };
  catchUp();
}