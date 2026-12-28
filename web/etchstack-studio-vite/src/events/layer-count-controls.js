/**
 * Layer-count controls — source wiring (etchstack HTML 2220–2222): the 3L–6L preset
 * segmented buttons plus the − / + stack buttons, all routed through setLayerCount
 * (clamp 2..8). D-11: no 2L preset button exists, matching the source.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { setLayerCount } from '../layers/layer-model.js';
import { syncDrawLayerSelect } from './draw-controls.js';

export function initLayerCountControls() {
  document.querySelectorAll('#layerPresets button').forEach(b =>
    b.addEventListener('click', () => { setLayerCount(Number(b.dataset.preset)); syncDrawLayerSelect(); })
  );
  $('addLayerBtn').addEventListener('click', () => { setLayerCount(state.layers.length + 1); syncDrawLayerSelect(); });
  $('removeLayerBtn').addEventListener('click', () => { setLayerCount(state.layers.length - 1); syncDrawLayerSelect(); });
}