/**
 * Bootstrap — the source IIFE's bottom-up wiring order (etchstack HTML 2131–2315):
 * every event module is initialized once (delegated bindings survive DOM rebuilds),
 * then the sample artwork is generated, which kicks off the first pipeline run —
 * exactly like the source's final `generateSampleImage()` call (line 2315).
 */
import { initTabs } from './events/tabs.js';
import { initImageInput } from './events/image-input.js';
import { initToneControls } from './events/tone-controls.js';
import { initDitherControls } from './events/dither-controls.js';
import { initModeControls } from './events/mode-controls.js';
import { initDisplayControls } from './events/display-controls.js';
import { initLayerCountControls } from './events/layer-count-controls.js';
import { initLayerControls } from './events/layer-controls.js';
import { initHistogramDrag } from './events/histogram-drag.js';
import { initSplitScrub } from './events/split-scrub.js';
import { initCanvasViewport } from './events/canvas-viewport.js';
import { initExportControls } from './events/export-controls.js';
import { initTraceControls } from './events/trace-controls.js';
import { initStageResize } from './events/stage-resize.js';
import { initSidebarToggles } from './events/sidebar-toggle.js';
import { initDepthControls } from './events/depth-controls.js';
import { initUltraControls } from './events/ultra-controls.js';
import { initView3DControls } from './events/view3d-controls.js';
import { initSimControls } from './events/sim-controls.js';
import { initDrawControls } from './events/draw-controls.js';
import { initAiControls } from './events/ai-controls.js';
import { show3DView } from './three/view3d.js';
import { loadDefaultSample } from './core/default-sample.js';

export function bootstrap() {
  initTabs();
  initImageInput();
  initToneControls();
  initDitherControls();
  initModeControls();
  initDisplayControls();
  initLayerCountControls();
  initLayerControls();
  initHistogramDrag();
  initSplitScrub();
  initCanvasViewport();
  initExportControls();
  initTraceControls();
  initStageResize();
  initSidebarToggles();
  initDepthControls();
  initUltraControls();
  initView3DControls();
  initSimControls();
  initDrawControls();
  initAiControls();

  loadDefaultSample();
  // D-32: the bench lives in tab 1 now — boot its 3D pane right away
  show3DView();
}