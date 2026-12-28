/**
 * Layer stack — source `renderLayerStack` markup (etchstack HTML 1803–1847).
 * Pure builder. Per layer: color swatch, name, meta (≤cutoff · coverage), B&W solo,
 * Grade toggle, visibility, download; Cutoff/Floor sliders per the showCut/showFloor
 * rules; the collapsible Grade panel (brightness/contrast/gamma/edge/smooth/invert);
 * Opacity slider.
 *
 * showCut / showFloor rules (verbatim from source 1813–1818):
 *   artist:  cutoff on pass 1 when N=2, else on every pass except the last;
 *            floor on every pass except the first (and except pass 2 when N≥3).
 *   other:   cutoff on every pass except the last; floor on every pass except the first.
 *
 * All listeners are attached by events/layer-controls.js via delegation (D-05) —
 * the source re-bound them after every innerHTML rebuild; delegation removes that need.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';

export function renderLayerStack() {
  const list = $('layerList');
  list.innerHTML = '';
  const isArtist = state.dither === 'artist';
  // D-27: display order reversed — last pass first
  for (let idx = state.layers.length - 1; idx >= 0; idx--) {
    const layer = state.layers[idx];
    const N = state.layers.length;
    const isLast = idx === N - 1;
    const isSolo = state.soloIndex === idx;
    // Artist passes use their own knobs: outline = cutoff only when N=2, mass = cutoff,
    // shades = floor+cutoff, dimple = floor. Every slider feeds just this layer.
    const showCut = isArtist
      ? ((idx === 0 && N === 2) || (idx > 0 && !isLast))
      : !isLast;
    const showFloor = isArtist
      ? (idx === 0 ? false : (idx === 1 && N >= 3 ? false : true))
      : idx !== 0;
    const item = document.createElement('div');
    item.className = 'layer-item' + (isSolo ? ' solo' : '') + (layer.graded ? ' graded' : '');
    item.innerHTML = `
      <div class="layer-top">
        <input type="color" class="layer-swatch" value="${layer.color}" data-color="${idx}" />
        <span class="layer-name">L${idx + 1}</span>
        <span class="layer-meta">≤${layer.threshold} · ${(state.coverage[idx] || 0).toFixed(1)}%</span>
        <button class="icon-btn ${isSolo ? 'active' : ''}" data-solo="${idx}">B&amp;W</button>
        <button class="icon-btn ${layer.graded ? 'active' : ''}" data-grade="${idx}" title="Per-layer tone &amp; relief">Grade</button>
        <button class="icon-btn ${layer.visible ? '' : 'off'}" data-vis="${idx}">${layer.visible ? '👁' : '✕'}</button>
        <button class="icon-btn" data-dl="${idx}">↓</button>
      </div>
      ${showCut ? `<div class="ctrl"><div class="ctrl-row"><label>Cutoff</label><span class="val">${layer.threshold}</span></div><input type="range" min="1" max="254" value="${layer.threshold}" data-thresh="${idx}" /></div>` : ''}
      ${showFloor ? `<div class="ctrl"><div class="ctrl-row"><label>Floor</label><span class="val">${layer.floor}</span></div><input type="range" min="0" max="254" value="${layer.floor}" data-floor="${idx}" /></div>` : ''}
      <div class="layer-grade">
        <div class="ctrl"><div class="ctrl-row"><label>Brightness</label><span class="val">${layer.grade.brightness}</span></div><input type="range" min="-100" max="100" value="${layer.grade.brightness}" data-b="${idx}" /></div>
        <div class="ctrl"><div class="ctrl-row"><label>Contrast</label><span class="val">${layer.grade.contrast}</span></div><input type="range" min="-100" max="100" value="${layer.grade.contrast}" data-c="${idx}" /></div>
        <div class="ctrl"><div class="ctrl-row"><label>Gamma</label><span class="val">${layer.grade.gamma.toFixed(2)}</span></div><input type="range" min="0.25" max="2.5" step="0.05" value="${layer.grade.gamma}" data-g="${idx}" /></div>
        <div class="ctrl"><div class="ctrl-row"><label>Edge Detail</label><span class="val">${layer.grade.edge}%</span></div><input type="range" min="0" max="100" step="5" value="${layer.grade.edge}" data-e="${idx}" /></div>
        <div class="ctrl"><div class="ctrl-row"><label>Smoothing</label><span class="val">${layer.grade.smooth.toFixed(1)} px</span></div><input type="range" min="0" max="4" step="0.5" value="${layer.grade.smooth}" data-s="${idx}" /></div>
        <label class="check-row"><span>Invert This Layer</span><input type="checkbox" data-inv="${idx}" ${layer.grade.invert ? 'checked' : ''} /></label>
      </div>
      <div class="ctrl">
        <div class="ctrl-row"><label>Opacity</label><span class="val">${Math.round(layer.opacity * 100)}%</span></div>
        <input type="range" min="0" max="100" value="${Math.round(layer.opacity * 100)}" data-op="${idx}" />
      </div>
    `;
    list.appendChild(item);
  }
}