/**
 * Layer-stack interaction wiring — the source's per-render bindings inside
 * `renderLayerStack` (etchstack HTML 1849–1902), converted to delegated listeners on
 * the static `#layerList` container (D-05). Every handler matches the source 1:1:
 *
 *  data-color  input  → layer color; canvas + strip + histogram
 *  data-solo   click  → toggle B&W solo; stack + strip + canvas
 *  data-vis    click  → toggle visibility; stack + canvas
 *  data-dl     click  → export that layer's stencil PNG
 *  data-grade  click  → toggle the Grade panel (class toggles only, no pipeline)
 *  data-thresh input  → cutoff clamp 1..254, debounced pipeline (rebuild stack)
 *  data-floor  input  → floor clamp 0..254, debounced pipeline (rebuild stack)
 *  data-b/c/g/e/s input → that layer's grade value + inline .val label, debounced (no rebuild)
 *  data-inv    change → that layer's invert, debounced (no rebuild)
 *  data-op     input  → opacity 0..1, canvas only
 *
 * D-12: no buildTrace() calls here — the trace rebuilds on every SVG-tab entry
 * (events/tabs.js) and at the end of every pipeline run while that tab is active
 * (core/pipeline.js), so these handlers can never leave the vector view stale.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { clamp } from '../utils/math.js';
import { showToast } from '../ui/toast.js';
import { debouncedPipeline } from '../core/pipeline.js';
import { projectStencilPass } from '../sim/etch-sim.js';
import { renderMainCanvas } from '../render/main-canvas.js';
import { renderHistogram } from '../render/histogram.js';
import { renderLayerStack } from '../render/layer-stack.js';
import { renderTutorial } from '../render/tutorial.js';
import { exportSingleLayerPng } from '../export/png.js';

const GRADE_BINDINGS = [
  { attr: 'data-b', key: 'brightness', fmt: v => String(v) },
  { attr: 'data-c', key: 'contrast', fmt: v => String(v) },
  { attr: 'data-g', key: 'gamma', fmt: v => v.toFixed(2) },
  { attr: 'data-e', key: 'edge', fmt: v => v + '%' },
  { attr: 'data-s', key: 'smooth', fmt: v => v.toFixed(1) + ' px' }
];

export function initLayerControls() {
  const list = $('layerList');

  list.addEventListener('click', e => {
    const soloBtn = e.target.closest('[data-solo]');
    if (soloBtn) {
      const i = Number(soloBtn.dataset.solo);
      state.soloIndex = state.soloIndex === i ? -1 : i;
      renderLayerStack(); renderMainCanvas();
      return;
    }
    // D-33: the strip's bridge toggles now live between the stack cards
    const bridgeBtn = e.target.closest('[data-bridge]');
    if (bridgeBtn) {
      const g = Number(bridgeBtn.dataset.bridge);
      state.repaintBetween[g] = !state.repaintBetween[g];
      renderLayerStack(); renderTutorial();
      return;
    }
    const visBtn = e.target.closest('[data-vis]');
    if (visBtn) {
      const i = Number(visBtn.dataset.vis);
      state.layers[i].visible = !state.layers[i].visible;
      renderLayerStack(); renderMainCanvas();
      return;
    }
    const dlBtn = e.target.closest('[data-dl]');
    if (dlBtn) {
      exportSingleLayerPng(Number(dlBtn.dataset.dl));
      return;
    }
    // D-39: project this layer as the simulator's stencil pass
    const passBtn = e.target.closest('[data-pass]');
    if (passBtn) {
      const projected = projectStencilPass(Number(passBtn.dataset.pass));
      if (projected >= 0) {
        const sel = $('simStencil');
        if (sel) sel.value = String(projected);
        showToast(`PASS ${String(projected + 1).padStart(2, '0')} projected — scratch stays inside its mask.`);
        renderLayerStack();   // refresh the ⚡ active markers
      }
      return;
    }
    const gradeBtn = e.target.closest('[data-grade]');
    if (gradeBtn) {
      const i = Number(gradeBtn.dataset.grade);
      state.layers[i].graded = !state.layers[i].graded;
      gradeBtn.classList.toggle('active', state.layers[i].graded);
      gradeBtn.closest('.layer-item').classList.toggle('graded', state.layers[i].graded);
    }
  });

  list.addEventListener('input', e => {
    const el = e.target;
    const d = el.dataset;

    if (d.color !== undefined) {
      state.layers[Number(d.color)].color = el.value;
      renderMainCanvas(); renderHistogram();
      return;
    }
    if (d.thresh !== undefined) {
      state.layers[Number(d.thresh)].threshold = clamp(Number(el.value), 1, 254);
      debouncedPipeline(true);
      return;
    }
    if (d.floor !== undefined) {
      state.layers[Number(d.floor)].floor = clamp(Number(el.value), 0, 254);
      debouncedPipeline(true);
      return;
    }
    if (d.op !== undefined) {
      state.layers[Number(d.op)].opacity = Number(el.value) / 100;
      renderMainCanvas();
      return;
    }
    const binding = GRADE_BINDINGS.find(b => d[b.attr.slice(5)] !== undefined);
    if (binding) {
      const layer = state.layers[Number(d[binding.attr.slice(5)])];
      layer.grade[binding.key] = Number(el.value);
      const valEl = el.closest('.ctrl').querySelector('.val');
      if (valEl) valEl.textContent = binding.fmt(layer.grade[binding.key]);
      debouncedPipeline(false);
    }
  });

  list.addEventListener('change', e => {
    const inv = e.target.closest('[data-inv]');
    if (inv) {
      state.layers[Number(inv.dataset.inv)].grade.invert = inv.checked;
      debouncedPipeline(false);
    }
  });
}