/**
 * Global Tone & Relief card — source wiring (etchstack HTML 2149–2162, 2181–2202):
 * the five global sliders (bindRange), invert toggle, Detail Resolution
 * (re-syncs proc size) and Reset. D-22: every global change seeds the layers'
 * grades in realtime — the manual "Seed Layers" button is gone.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { runPipeline, debouncedPipeline } from '../core/pipeline.js';
import { syncDimensions } from '../core/image-source.js';
import { seedLayersFromGlobal } from '../layers/layer-model.js';

export function initToneControls() {
  const bindRange = (id, labelId, fmt, key) => {
    $(id).addEventListener('input', e => {
      state[key] = Number(e.target.value);
      $(labelId).textContent = fmt(state[key]);
      seedLayersFromGlobal();
      debouncedPipeline(true);
    });
  };
  bindRange('brightness', 'brightnessVal', v => v, 'brightness');
  bindRange('contrast', 'contrastVal', v => v, 'contrast');
  bindRange('gamma', 'gammaVal', v => v.toFixed(2), 'gamma');
  bindRange('edgeBoost', 'edgeBoostVal', v => `${v}%`, 'edgeBoost');
  bindRange('blur', 'blurVal', v => `${v.toFixed(1)} px`, 'blur');

  $('invertToggle').addEventListener('change', e => { state.invert = e.target.checked; seedLayersFromGlobal(); runPipeline(true); });

  $('detailSel').addEventListener('change', e => {
    state.detailCap = Number(e.target.value);
    syncDimensions();
    runPipeline(true);
  });

  $('resetToneBtn').addEventListener('click', () => {
    state.brightness = 0; state.contrast = 18; state.gamma = 1.0; state.edgeBoost = 0; state.blur = 0; state.invert = false;
    $('brightness').value = 0; $('brightnessVal').textContent = '0';
    $('contrast').value = 18; $('contrastVal').textContent = '18';
    $('gamma').value = 1.0; $('gammaVal').textContent = '1.00';
    $('edgeBoost').value = 0; $('edgeBoostVal').textContent = '0%';
    $('blur').value = 0; $('blurVal').textContent = '0.0 px';
    $('invertToggle').checked = false;
    seedLayersFromGlobal();
    runPipeline(true);
  });
}