/**
 * Dither mode selector — source wiring (etchstack HTML 2173–2179): badge takes the
 * first word of the selected option, note comes from DITHER_NOTES, mode UI syncs,
 * pipeline rebuilds the layer stack (knob visibility depends on artist mode).
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { DITHER_NOTES } from '../state/constants.js';
import { runPipeline, debouncedPipeline } from '../core/pipeline.js';
import { syncModeUi } from './mode-controls.js';

export function initDitherControls() {
  $('ditherSelect').addEventListener('change', e => {
    state.dither = e.target.value;
    $('ditherBadge').textContent = e.target.selectedOptions[0].text.split(' ')[0];
    $('ditherNote').textContent = DITHER_NOTES[state.dither] || '';
    syncModeUi();
    runPipeline(true);
  });

  // D-37: depth-detail mix — the depthmap's form rides on every pass's grey
  const mix = $('depthMix');
  mix.addEventListener('input', e => {
    state.depthMix = Number(e.target.value);
    $('depthMixVal').textContent = `${state.depthMix}%`;
    debouncedPipeline(true);
  });
}