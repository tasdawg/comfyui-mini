/**
 * Tab 1 canvas viewport — drag to pan, wheel to zoom, mirroring the trace
 * viewport's interaction (source HTML 2301–2313, rebuilt for #mainCanvas /
 * #canvasStage). The stage clips the canvas (overflow:hidden) and shows a
 * grab/grabbing cursor; zoom/pan are a pure CSS transform on the canvas, so
 * no pipeline re-run is needed.
 *
 * Shift stays reserved for the split-scrub gesture (events/split-scrub.js),
 * so shift-drags never start a pan.
 */
import { $ } from '../utils/dom.js';
import { clamp } from '../utils/math.js';
import { state } from '../state/state.js';
import { applyCanvasTransform } from '../render/main-canvas.js';

export function initCanvasViewport() {
  const cvp = $('canvasStage');
  let cvDrag = false, cvSx = 0, cvSy = 0;

  // --- Wheel zoom (source 2303–2307 factors) ---
  cvp.addEventListener('wheel', e => {
    e.preventDefault();
    state.canvasView.zoom = clamp(state.canvasView.zoom * (e.deltaY < 0 ? 1.12 : 0.89), 0.25, 6);
    applyCanvasTransform();
  }, { passive: false });

  // --- Drag to pan (source 2308–2310) — suppressed while drawing (D-29) ---
  cvp.addEventListener('mousedown', e => {
    if (e.shiftKey) return; // Shift stays reserved for the original-vs-stencil scrub
    if (state.drawMode) return; // D-29: drag paints, not pans
    cvDrag = true;
    cvSx = e.clientX - state.canvasView.panX;
    cvSy = e.clientY - state.canvasView.panY;
    cvp.classList.add('dragging');
  });
  window.addEventListener('mouseup', () => {
    cvDrag = false;
    cvp.classList.remove('dragging');
  });
  window.addEventListener('mousemove', e => {
    if (!cvDrag) return;
    state.canvasView.panX = e.clientX - cvSx;
    state.canvasView.panY = e.clientY - cvSy;
    applyCanvasTransform();
  });

  // --- Zoom buttons (source 2311–2313) ---
  $('canvasZoomIn').addEventListener('click', () => {
    state.canvasView.zoom = clamp(state.canvasView.zoom * 1.2, 0.25, 6);
    applyCanvasTransform();
  });
  $('canvasZoomOut').addEventListener('click', () => {
    state.canvasView.zoom = clamp(state.canvasView.zoom / 1.2, 0.25, 6);
    applyCanvasTransform();
  });
  $('canvasZoomFit').addEventListener('click', () => {
    state.canvasView.zoom = 1;
    state.canvasView.panX = 0;
    state.canvasView.panY = 0;
    applyCanvasTransform();
  });
}
