/**
 * Ultra detail chain (D-34) — one combined hires field built from two sources:
 *
 *   base  = the developed DA V2 depth map (develop/develop.js), bilinearly
 *           upsampled onto the grid — the macro form of the subject;
 *   micro = the etch passes on top of it: every pass mask's boundary band
 *           (dilate XOR erode, passes/morphology.js) becomes a raised ridge,
 *           the quantized pass index becomes clustered-dot halftone stipple,
 *           and both are gated by `room` — bites get the most headroom over
 *           deep, flat background and less over raised silhouettes (the local
 *           depth gradient protects the edges).
 *
 *   field = clamp(depthWeight × base + detail × room × micro, 0, 1)
 *
 * The field is heights (near = bright / raised), so it feeds the 3D `ultra`
 * relief source directly, the plate auto-steps (bite scaled by 1 − field) and
 * the 16-bit height PNG export. Pure computation + a thumbnail painter; the
 * event wiring lives in events/ultra-controls.js.
 */
import { state } from '../state/state.js';
import { developCached } from './develop.js';
import { clamp } from '../utils/math.js';
import { $ } from '../utils/dom.js';
import { dilateMask, erodeMask } from '../passes/morphology.js';
import { rebuild3D, is3DReady } from '../three/view3d.js';

/** Bilinear sampler over a w×h float array; u,v in [0,1] → [0,1]. */
export function makeBilinear(arr, w, h) {
  return (u, v) => {
    const x = clamp(u, 0, 1) * (w - 1);
    const y = clamp(v, 0, 1) * (h - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const a = arr[y0 * w + x0], b = arr[y0 * w + x1];
    const c = arr[y1 * w + x0], e = arr[y1 * w + x1];
    return (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
  };
}

/** Grid resolution for the given hires multiplier, capped at ~6 MP. */
function gridDims(k) {
  let gw = state.procWidth * k, gh = state.procHeight * k;
  const CAP = 6_000_000;
  if (gw * gh > CAP) {
    const s = Math.sqrt(CAP / (gw * gh));
    gw = Math.max(64, Math.round(gw * s));
    gh = Math.max(64, Math.round(gh * s));
  }
  return [gw, gh];
}

/** Pass-mask boundary band at proc resolution: dilate XOR erode (1 px ring).
 *  Reuses the pass morphology kernels so the ridges trace exactly the sliced
 *  mask boundaries the layer stack shows. */
function maskEdgeBand(mask, W, H) {
  const dil = dilateMask(mask, W, H);
  const ero = erodeMask(mask, W, H);
  const band = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) band[i] = dil[i] !== ero[i] ? 1 : 0;
  return band;
}

/** Deterministic per-cell hash in [0,1). */
function cellHash(cx, cy) {
  const h = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

/** Recompute state.ultra.field from depth + masks + params. Safe to call any
 *  time; clears the field when nothing to combine is available. */
export function computeUltraField() {
  const u = state.ultra;
  const W = state.procWidth, H = state.procHeight;
  if (!W || !H) { u.field = null; return null; }
  const [gw, gh] = gridDims(u.hires);
  const d = state.depth;

  // ---- macro base: developed depth map, bilinear onto the grid ----
  let base = null;
  if (d.raw && d.w > 1 && d.h > 1) {
    const dev = developCached(d.raw, d.w, d.h, d.develop, d.rawLo, d.rawHi);
    const sample = makeBilinear(dev, d.w, d.h);
    base = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      const v = y / (gh - 1);
      for (let x = 0; x < gw; x++) base[y * gw + x] = sample(x / (gw - 1), v);
    }
  }

  // ---- micro: mask edge bands (proc res) upsampled per pass ----
  const masks = state.layerMasks;
  const N = state.layers.length;
  const quant = state.quantized;
  const hasMasks = masks.length > 0;
  let bands = null;
  if (hasMasks) {
    bands = [];
    for (let l = 0; l < masks.length; l++) bands.push(maskEdgeBand(masks[l], W, H));
  }

  const field = new Float32Array(gw * gh);
  const cell = Math.max(2, Math.round(5 * u.microScale));
  const qNorm = Math.max(1, N - 1);
  const dw = u.depthWeight, da = u.detail, eg = u.edgeGain;

  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    const vProc = Math.min(H - 1, Math.round(y * H / gh));
    const cy = (y / cell) | 0;
    const fy = (y % cell + 0.5) / cell - 0.5;
    for (let x = 0; x < gw; x++) {
      const i = row + x;
      const uProc = Math.min(W - 1, Math.round(x * W / gw));
      const b = base ? base[i] : 0;

      let micro = 0;
      if (bands) {
        for (let l = 0; l < bands.length; l++) {
          // nearest-sample the proc-res band (edges are 1 px there)
          const s = bands[l][vProc * W + uProc];
          if (s) micro += eg * 0.9;
        }
        // stipple from the quantized pass index (dither texture → dots)
        const q = quant ? quant[vProc * W + uProc] / qNorm : 0;
        if (q > 0) {
          const cx = (x / cell) | 0;
          const fx = (x % cell + 0.5) / cell - 0.5;
          const dens = cellHash(cx, cy);
          const dist = Math.sqrt(fx * fx + fy * fy);
          if (dens < q * 0.55 && dist < 0.42 * Math.sqrt(q)) micro += 0.5;
        }
      }

      // room: deep, flat background bites hardest; silhouettes stay crisp
      let room = 1;
      if (base) {
        const xl = base[row + Math.max(0, x - 1)], xr = base[row + Math.min(gw - 1, x + 1)];
        const yu = base[Math.max(0, y - 1) * gw + x], yd = base[Math.min(gh - 1, y + 1) * gw + x];
        const grad = Math.min(1, (Math.abs(xr - xl) + Math.abs(yd - yu)) * 6);
        room = 0.25 + 0.75 * (1 - b) * (1 - grad * 0.5);
      }

      field[i] = clamp((base ? dw * b : 0) + da * room * micro, 0, 1);
    }
  }

  u.w = gw; u.h = gh; u.field = field;
  return field;
}

/** Paint one field canvas (nearest sample); placeholder when unarmed. */
function drawFieldInto(cv, placeholder) {
  if (!cv) return;
  const u = state.ultra;
  const ctx = cv.getContext('2d');
  if (!u.on || !u.field) {
    ctx.fillStyle = '#141416';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#52525b';
    ctx.font = '10px monospace';
    ctx.fillText(placeholder, 8, cv.height / 2);
    return;
  }
  const W = cv.width, H = cv.height;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const { field, w, h } = u;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(h - 1, Math.floor(y * h / H));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(w - 1, Math.floor(x * w / W));
      const g = Math.round(clamp(field[sy * w + sx], 0, 1) * 255);
      const p = (y * W + x) * 4;
      d[p] = g; d[p + 1] = g; d[p + 2] = g; d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Paint the combined field into the Ultra Detail thumb AND the big
 *  hi-res preview card beside the Layer Stack (D-36). */
export function renderUltraThumb() {
  const u = state.ultra;
  const label = u.on
    ? (u.field ? `${u.hires}× · ${u.w}×${u.h}` : 'no source')
    : 'off';
  const badge = $('ultraBadge');
  if (badge) badge.textContent = label;
  const bigBadge = $('ultraBigBadge');
  if (bigBadge) bigBadge.textContent = u.on ? label : 'off';
  drawFieldInto($('ultraThumb'), 'arm Depth-layered ultra + run depth');
  drawFieldInto($('ultraBig'), 'Scene → Ultra arms it automatically');
}

/** Recompute + thumbnail + keep the 3D pane in sync when it shows ultra. */
export function refreshUltra() {
  if (!state.ultra.on) {
    state.ultra.field = null;
    renderUltraThumb();
    return;
  }
  computeUltraField();
  renderUltraThumb();
  if (is3DReady() && state.three3d.mode === 'ultra') rebuild3D({ reframe: false });
}