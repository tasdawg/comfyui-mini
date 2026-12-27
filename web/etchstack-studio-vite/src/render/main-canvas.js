/**
 * Composite stencil canvas — source `renderMainCanvas` (etchstack HTML 1658–1712).
 * Three display modes, in priority order:
 *   1. shift-scrub split: original grey left of the divider, white divider line
 *   2. solo B&W: the solo layer's mask as black-on-white
 *   3. composite: base (toned grey, or flat 16 without underlay) tinted toward the
 *      pixel's deepest-stage layer color by masterOpacity × layer.opacity
 * Also updates `#stageModeTitle`.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { hexToRgb } from '../utils/color.js';

export const mainCanvas = $('mainCanvas');
const mainCtx = mainCanvas.getContext('2d');

export function renderMainCanvas() {
  const W = state.procWidth, H = state.procHeight;
  const img = mainCtx.createImageData(W, H);
  const out = img.data;
  const gray = state.gray;
  const q = state.quantized;
  const rgbs = state.layers.map(l => hexToRgb(l.color));
  const splitCol = state.splitActive ? Math.floor(state.splitX * W) : -1;
  const isSolo = state.soloIndex >= 0 && state.soloIndex < state.layers.length;

  $('stageModeTitle').textContent = isSolo
    ? `Solo B&W Stencil — PASS ${String(state.soloIndex + 1).padStart(2, '0')} (${state.etchMode})`
    : 'Composite Color-Masked Stencil Canvas';

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = i * 4;
      const g = gray[i];
      if (state.splitActive && x < splitCol) {
        out[p] = g; out[p + 1] = g; out[p + 2] = g; out[p + 3] = 255;
      } else if (isSolo) {
        const v = state.layerMasks[state.soloIndex][i] ? 0 : 255;
        out[p] = v; out[p + 1] = v; out[p + 2] = v; out[p + 3] = 255;
      } else {
        const lIdx = q[i];
        const layer = state.layers[lIdx];
        const base = state.showBase ? g : 16;
        if (layer && layer.visible) {
          const a = state.masterOpacity * layer.opacity;
          const invA = 1 - a;
          const c = rgbs[lIdx];
          out[p] = Math.round(base * invA + c[0] * a);
          out[p + 1] = Math.round(base * invA + c[1] * a);
          out[p + 2] = Math.round(base * invA + c[2] * a);
        } else {
          out[p] = base; out[p + 1] = base; out[p + 2] = base;
        }
        out[p + 3] = 255;
      }
    }
  }
  mainCtx.putImageData(img, 0, 0);

  if (state.splitActive) {
    mainCtx.save();
    mainCtx.strokeStyle = '#fafafa';
    mainCtx.lineWidth = 2;
    mainCtx.beginPath();
    mainCtx.moveTo(splitCol, 0);
    mainCtx.lineTo(splitCol, H);
    mainCtx.stroke();
    mainCtx.restore();
  }
}

/** Viewport pan/zoom transform — pure CSS on #mainCanvas, same idiom as
 *  applyTraceTransform. Interaction lives in events/canvas-viewport.js. */
export function applyCanvasTransform() {
  mainCanvas.style.transform = `translate(${state.canvasView.panX}px, ${state.canvasView.panY}px) scale(${state.canvasView.zoom})`;
  $('canvasZoomBadge').textContent = `${Math.round(state.canvasView.zoom * 100)}%`;
}