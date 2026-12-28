/**
 * Separated sequence strip — source `renderSequenceStrip` (etchstack HTML 1714–1772).
 * Pure builder: one card per pass (mask tinted 45% of the layer color over #f8fafc,
 * PASS header with artist name + coverage %) plus a bridge button between passes
 * (REPAINT / RE-MASK vs KEEP MASK). Card clicks and bridge toggles are wired by
 * events/sequence-controls.js via delegation (D-05).
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { hexToRgb } from '../utils/color.js';
import { artistPassName } from '../passes/pass-names.js';

export function renderSequenceStrip() {
  const grid = $('sequenceGrid');
  grid.innerHTML = '';
  const W = state.procWidth, H = state.procHeight;

  // D-27: the sequence reads in the opposite direction — last pass first,
  // so the background-biting passes lead the run
  for (let idx = state.layers.length - 1; idx >= 0; idx--) {
    const layer = state.layers[idx];
    const card = document.createElement('div');
    card.className = 'seq-card' + (state.soloIndex === idx ? ' solo' : '');
    card.dataset.solocard = idx;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const out = img.data;
    const mask = state.layerMasks[idx];
    const [r, g, b] = hexToRgb(layer.color);

    for (let i = 0; i < W * H; i++) {
      const p = i * 4;
      if (mask[i]) {
        out[p] = Math.round(r * 0.45);
        out[p + 1] = Math.round(g * 0.45);
        out[p + 2] = Math.round(b * 0.45);
      } else {
        out[p] = 248; out[p + 1] = 250; out[p + 2] = 252;
      }
      out[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    card.innerHTML = `
      <div class="seq-head">
        <span><i class="seq-dot" style="background:${layer.color}"></i>PASS ${String(idx + 1).padStart(2, '0')}${state.dither === 'artist' ? ' · ' + artistPassName(idx) : ''}</span>
        <span>${(state.coverage[idx] || 0).toFixed(1)}%</span>
      </div>
    `;
    card.appendChild(c);
    grid.appendChild(card);

    if (idx > 0) {
      const gap = idx - 1;   // bridge belongs to the gap between idx-1 and idx
      const repaint = !!state.repaintBetween[gap];
      const btn = document.createElement('button');
      btn.className = 'bridge-btn' + (repaint ? ' repaint' : '');
      btn.dataset.bridge = gap;
      btn.textContent = repaint ? 'REPAINT / RE-MASK' : 'KEEP MASK';
      btn.title = 'Toggle between repainting/re-masking or keeping existing mask';
      grid.appendChild(btn);
    }
  }
}