/**
 * Depth detail on layers (D-37) — the developed DA V2 depth map's
 * high-frequency form, sampled onto the proc grid and stored as
 * `state.depthDetail` (Float32, detail = depth − local 3×3 mean, so it is
 * ~0 on flat fields and ±0.1–0.4 on depth edges).
 *
 * core/layer-grey.js adds `depthMix% × detail × gain` into every pass's grey
 * before dithering/slicing, so the layer masks (and therefore the Layer
 * Stack, composite and plate) follow the depthmap's layers. Pure compute —
 * the slider wiring lives in events/dither-controls.js.
 *
 * Self-contained bilinear sampler on purpose: importing the one from
 * depth/ultra.js would drag the three/view3d chain into the core slice path.
 */
import { state } from '../state/state.js';
import { developCached } from './develop.js';
import { clamp } from '../utils/math.js';

/** Bilinear sample of the developed depth map at proc resolution. */
function sampleDepth(dev, dw, dh, W, H) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = clamp(y / Math.max(1, H - 1), 0, 1) * (dh - 1);
    const y0 = Math.floor(v), y1 = Math.min(dh - 1, y0 + 1);
    const fy = v - y0;
    for (let x = 0; x < W; x++) {
      const u = clamp(x / Math.max(1, W - 1), 0, 1) * (dw - 1);
      const x0 = Math.floor(u), x1 = Math.min(dw - 1, x0 + 1);
      const fx = u - x0;
      const a = dev[y0 * dw + x0], b = dev[y0 * dw + x1];
      const c = dev[y1 * dw + x0], e = dev[y1 * dw + x1];
      out[y * W + x] = (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
    }
  }
  return out;
}

/** Recompute state.depthDetail from the current depth map + proc size.
 *  Null when there is nothing to mix (no depth run yet). */
export function refreshDepthDetail() {
  const d = state.depth;
  const W = state.procWidth, H = state.procHeight;
  if (!d.raw || d.w < 2 || d.h < 2 || !W || !H) { state.depthDetail = null; return; }
  const dev = developCached(d.raw, d.w, d.h, d.develop, d.rawLo, d.rawHi);
  const depth = sampleDepth(dev, d.w, d.h, W, H);
  // high-frequency form: depth minus its 3×3 local mean (clamped edges)
  const detail = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const yu = Math.max(0, y - 1) * W, yd = Math.min(H - 1, y + 1) * W, yc = y * W;
    for (let x = 0; x < W; x++) {
      const xl = Math.max(0, x - 1), xr = Math.min(W - 1, x + 1);
      const mean = (
        depth[yu + xl] + depth[yu + x] + depth[yu + xr] +
        depth[yc + xl] + depth[yc + x] + depth[yc + xr] +
        depth[yd + xl] + depth[yd + x] + depth[yd + xr]
      ) / 9;
      detail[yc + x] = depth[yc + x] - mean;
    }
  }
  state.depthDetail = detail;
}