/**
 * Layer model — source `setLayerCount` (etchstack HTML 2204–2219).
 * Rebuilds the layer list for a requested count (clamped 2..8): evenly spaced
 * cutoffs ((i+1)/n·255, last forced to 255), floors (i/n·255, first 0), grade
 * seeded from the current global Tone & Relief (D-22), LIGHTBURN_COLORS
 * cycling, visible, opacity 1. Solo resets; preset buttons sync; pipeline
 * rebuilds. Note (D-11): the UI has no 2L preset button — 2L is reachable via
 * remove only, exactly like the source.
 */
import { state } from '../state/state.js';
import { LIGHTBURN_COLORS } from '../state/constants.js';
import { clamp } from '../utils/math.js';
import { runPipeline } from '../core/pipeline.js';

/** The global Tone & Relief values as a per-layer grade object. */
export function gradeFromGlobal() {
  return {
    brightness: state.brightness, contrast: state.contrast, gamma: state.gamma,
    edge: state.edgeBoost, smooth: state.blur, invert: state.invert
  };
}

/** Copy the global tone into every layer's grade (the old "Seed Layers"
 *  button's action — now also run live on every global change, D-22). */
export function seedLayersFromGlobal() {
  state.layers.forEach(l => { l.grade = gradeFromGlobal(); });
}

export function createLayers(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    threshold: i === count - 1 ? 255 : Math.round(((i + 1) / count) * 255),
    floor: i === 0 ? 0 : Math.round((i / count) * 255),
    graded: false,
    grade: gradeFromGlobal(),
    color: LIGHTBURN_COLORS[i % LIGHTBURN_COLORS.length],
    visible: true,
    opacity: 1.0
  }));
}

export function setLayerCount(count) {
  count = clamp(count, 2, 8);
  state.layers = createLayers(count);
  state.soloIndex = -1;
  document.querySelectorAll('#layerPresets button').forEach(b =>
    b.classList.toggle('active', Number(b.dataset.preset) === count)
  );
  runPipeline(true);
}