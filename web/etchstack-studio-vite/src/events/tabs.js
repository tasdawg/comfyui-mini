/**
 * Tab navigation — source tab-btn wiring (etchstack HTML 2132–2140).
 * D-12: the SVG view now exists; switching to it rebuilds the trace exactly like the
 * source's `if (btn.dataset.tab === 'svg') buildSvg();` (line 2138).
 * D-20: tab 3 boots the 3D scene lazily (three.js chunk) and re-frames on every switch.
 * D-29: entering tab 3 first returns the etch bench home if it was embedded in tab 1.
 */
import { $ } from '../utils/dom.js';
import { buildTrace } from '../trace/build-svg.js';
import { show3DView } from '../three/view3d.js';
import { unembedBench } from './bench-embed.js';

export function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      $(`view-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'svg') buildTrace();
      if (btn.dataset.tab === '3d') {
        unembedBench();
        show3DView();
      }
    });
  });
}
