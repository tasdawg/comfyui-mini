/**
 * Per-layer grey rendition — source `layerGrey` (etchstack HTML 1392–1398).
 * This is the isolation core: each pass gets its own rendition of the source
 * (toneTransform → edge detail → smoothing), then floor/cutoff slice that grey.
 * Nothing leaks across layers.
 *
 * D-07 (option A default): the selected dither is applied to this layer's own grey
 * here, instead of the source's dead global `workingGray` write. Passthrough modes
 * (threshold/grayscale/artist) skip the call entirely — identical result, no copy.
 */
import { state } from '../state/state.js';
import { toneTransform } from './tone.js';
import { applyEdgeBoost, boxBlur } from './filters.js';
import { applyDither } from './dither/index.js';

const PASSTHROUGH_DITHER = new Set(['threshold', 'grayscale', 'artist']);

export function layerGrey(l) {
  const W = state.procWidth, H = state.procHeight;
  let out = toneTransform(state.srcLum, W, H, l.grade);
  if (l.grade.edge !== 0) out = applyEdgeBoost(out, W, H, l.grade.edge);
  if (l.grade.smooth > 0) out = boxBlur(out, W, H, Math.round(l.grade.smooth));
  // D-37: depthmap detail rides on top of this pass's grey — the mask then
  // follows the depthmap's form. Applied pre-dither so ordered/diffusion
  // patterns texture the depth-modulated grey.
  const dd = state.depthDetail;
  if (dd && state.depthMix > 0) {
    const m = (state.depthMix / 100) * 320;
    const out2 = new Uint8ClampedArray(out.length);
    for (let i = 0; i < out.length; i++) out2[i] = out[i] + m * dd[i];
    out = out2;
  }
  if (!PASSTHROUGH_DITHER.has(state.dither)) out = applyDither(out, W, H, state.dither);
  return out;
}