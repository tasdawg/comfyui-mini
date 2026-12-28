/**
 * Etch-simulator wiring (D-23) — tab-3 simulator card: tool select, volt/amp
 * meters, stencil picker + hatch preview, auto-scratch / print / clear
 * buttons, and pointer painting on #simCanvas (burn or scratch, interpolated
 * along fast drags). Also owns the view swap: `syncSimView()` shows the 2D
 * plate hold and hides the 3D hold when the view select says "sim" (called
 * from events/view3d-controls.js), and rebuilds the plate chrome.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { showToast } from '../ui/toast.js';
import { onSourceImageChange } from '../core/image-events.js';
import {
  BRUSH, ensureSimBuffers, renderSim, renderHatch,
  burnAt, scratchAt, autoScratchHatch, printComposite, resetSimPlate
} from '../sim/etch-sim.js';

export function initSimControls() {
  const cv = $('simCanvas');
  if (!cv) return; // panel markup absent

  const toolSel = $('simTool');
  const badge = $('simToolBadge');
  const burnCard = $('simBurnCard');

  const refreshTool = () => {
    badge.textContent = state.sim.tool;
    if (burnCard) burnCard.hidden = state.sim.tool !== 'burn';
    renderSim(); // the hatch tint only shows while the scratch tool is armed
  };
  toolSel.addEventListener('change', e => { state.sim.tool = e.target.value; refreshTool(); });

  // --- volt / amp meters ---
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

  // --- stencil picker (tab-1 passes) ---
  const stencilSel = $('simStencil');
  const refreshStencil = () => {
    const N = state.layers.length;
    if (state.sim.stencil > N - 1) state.sim.stencil = 0;
    stencilSel.innerHTML = state.layers.map((l, i) =>
      `<option value="${i}"${i === state.sim.stencil ? ' selected' : ''}>PASS ${String(i + 1).padStart(2, '0')} · ${l.color}</option>`
    ).join('');
    stencilSel.value = String(state.sim.stencil);
  };
  stencilSel.addEventListener('change', e => {
    state.sim.stencil = Number(e.target.value);
    renderHatch();
    renderSim();
  });

  // --- buttons ---
  $('simAutoScratch').addEventListener('click', () => {
    if (autoScratchHatch()) showToast(`PASS ${String(state.sim.stencil + 1).padStart(2, '0')} hatch scratched away — metal exposed.`);
  });
  $('simPrint').addEventListener('click', () => {
    showToast(printComposite() ? 'Composite printed onto the plate.' : 'Nothing to print — run the pipeline in Tab 1 first.');
  });
  $('simClear').addEventListener('click', () => { resetSimPlate(); showToast('Plate cleared — fresh white resist.'); });

  // --- pointer painting ---
  const toCanvas = e => {
    const r = cv.getBoundingClientRect();
    return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)];
  };
  const applyTool = (x, y) => {
    if (state.sim.tool === 'burn') burnAt(x, y); else scratchAt(x, y);
  };
  let down = false, lastPt = null;
  cv.addEventListener('pointerdown', e => {
    down = true;
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* synthetic/edge pointer */ }
    lastPt = toCanvas(e);
    applyTool(lastPt[0], lastPt[1]);
    e.preventDefault();
  });
  cv.addEventListener('pointermove', e => {
    if (!down) return;
    const [x, y] = toCanvas(e);
    const [px, py] = lastPt;
    const dist = Math.hypot(x - px, y - py);
    const steps = Math.max(1, Math.floor(dist / (BRUSH / 2))); // no gaps on fast drags
    for (let i = 1; i <= steps; i++) {
      applyTool(px + (x - px) * i / steps, py + (y - py) * i / steps);
    }
    lastPt = [x, y];
  });
  const endDrag = () => { down = false; lastPt = null; };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);

  onSourceImageChange(() => {
    ensureSimBuffers();
    renderSim();
    renderHatch();
  });

  refreshTool();
  refreshMeters();
  refreshStencil();
}

/** Show/hide the 2D plate vs the 3D hold per the view select; refresh chrome. */
export function syncSimView() {
  const isSim = state.three3d.view === 'sim';
  const hold3d = $('view3dHold'), sim = $('simHold');
  if (hold3d) hold3d.hidden = isSim;
  if (sim) sim.hidden = !isSim;
  if (isSim) {
    ensureSimBuffers();
    // keep the stencil list in sync with the layer count, then repaint
    const sel = $('simStencil');
    if (sel) {
      const N = state.layers.length;
      if (state.sim.stencil > N - 1) state.sim.stencil = 0;
      sel.innerHTML = state.layers.map((l, i) =>
        `<option value="${i}"${i === state.sim.stencil ? ' selected' : ''}>PASS ${String(i + 1).padStart(2, '0')} · ${l.color}</option>`
      ).join('');
      sel.value = String(state.sim.stencil);
    }
    renderSim();
    renderHatch();
  }
}
