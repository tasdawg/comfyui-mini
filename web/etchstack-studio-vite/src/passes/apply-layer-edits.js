/**
 * Layer draw/erase edits (D-29) — applied on top of whatever the slice
 * engines produced, so hand-painted changes survive every pipeline run.
 *
 * `state.layerEdits[l]` is a Uint8Array at proc resolution:
 *   0 = untouched, 1 = forced ink (mask pixel on), 2 = forced erase (off).
 * After the overrides, coverage and the quantized band map are recomputed
 * from the edited masks so the composite tint, sequence strip, coverage
 * labels and the 3D terraces all agree with what was painted.
 */
import { state } from '../state/state.js';

/** Grow/shrink the edits arrays to match the layer count + image size.
 *  Existing edits are kept while dimensions match; a new image (or a size
 *  change) starts fresh. */
export function ensureLayerEdits() {
  const N = state.layers.length;
  const total = state.procWidth * state.procHeight;
  if (state.layerEdits.length > N) state.layerEdits.length = N;
  for (let l = 0; l < N; l++) {
    if (!state.layerEdits[l] || state.layerEdits[l].length !== total) {
      state.layerEdits[l] = new Uint8Array(total);
    }
  }
}

/** True when any pixel carries an edit (cheap skip for the recompute). */
export function hasLayerEdits() {
  for (const e of state.layerEdits) {
    if (!e) continue;
    for (let i = 0; i < e.length; i++) if (e[i]) return true;
  }
  return false;
}

/** Override the sliced masks with the painted edits, then recompute
 *  coverage + quantized from the edited masks. Call after sliceLayers(). */
export function applyLayerEdits() {
  ensureLayerEdits();
  if (!hasLayerEdits()) return;
  const W = state.procWidth, H = state.procHeight;
  const total = W * H;
  const N = state.layers.length;

  for (let l = 0; l < N; l++) {
    const e = state.layerEdits[l], m = state.layerMasks[l];
    if (!e || !m) continue;
    for (let i = 0; i < total; i++) {
      if (e[i] === 1) m[i] = 1;
      else if (e[i] === 2) m[i] = 0;
    }
  }

  // Coverage from the edited masks.
  for (let l = 0; l < N; l++) {
    const m = state.layerMasks[l];
    let c = 0;
    for (let i = 0; i < total; i++) c += m[i];
    state.coverage[l] = (c / total) * 100;
  }

  // Quantized band map: first edited mask containing the pixel (fallback:
  // the last layer, matching the source's default).
  const q = new Uint8Array(total).fill(N - 1);
  for (let l = 0; l < N; l++) {
    const m = state.layerMasks[l];
    for (let i = 0; i < total; i++) if (m[i] && q[i] === N - 1) q[i] = l;
  }
  state.quantized = q;
}

/** Wipe every edit (the draw bar's "Clear edits" button). */
export function clearLayerEdits() {
  for (const e of state.layerEdits) if (e) e.fill(0);
}