/**
 * Pipeline orchestration — source `runPipeline` (etchstack HTML 2117–2128),
 * `syncRepaintArray` (1235–1239) and `debouncedPipeline` (2129).
 *
 * The only orchestrator: it imports renderers and pass logic but never event modules
 * (architecture rule 4 — event wiring is delegated, so no re-bind hook is needed here).
 * D-12: the source's trailing `if (view-svg active) buildSvg()` (line 2127) is restored —
 * the trace rebuilds on every pipeline run while the SVG tab is showing.
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { debounce } from '../utils/debounce.js';
import { setStatusDims } from '../ui/status.js';
import { computeGrayscale } from './grayscale.js';
import { sliceLayers } from '../passes/slice.js';
import { renderMainCanvas } from '../render/main-canvas.js';
import { renderSequenceStrip } from '../render/sequence-strip.js';
import { renderHistogram } from '../render/histogram.js';
import { renderLayerStack } from '../render/layer-stack.js';
import { renderTutorial } from '../render/tutorial.js';
import { buildTrace } from '../trace/build-svg.js';
import { updateOverlay3D } from '../three/overlay3d.js';

function syncRepaintArray() {
  const needed = Math.max(0, state.layers.length - 1);
  while (state.repaintBetween.length < needed) state.repaintBetween.push(true);
  state.repaintBetween.length = needed;
}

export function runPipeline(rebuildStack = false) {
  syncRepaintArray();
  computeGrayscale();
  sliceLayers();
  renderMainCanvas();
  renderSequenceStrip();
  renderHistogram();
  renderTutorial();
  setStatusDims();
  if (rebuildStack) renderLayerStack();
  updateOverlay3D();   // D-28: keep the tab-1 3D overlay live while editing
  if ($('view-svg').classList.contains('active')) buildTrace();
}

export const debouncedPipeline = debounce((r = false) => runPipeline(r), 30);