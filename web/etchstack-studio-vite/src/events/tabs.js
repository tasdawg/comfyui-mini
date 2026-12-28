/**
 * Tab navigation — source tab-btn wiring (etchstack HTML 2132–2140).
 * D-12: the SVG view now exists; switching to it rebuilds the trace exactly like the
 * source's `if (btn.dataset.tab === 'svg') buildSvg();` (line 2138).
 * D-32: the 3D tab is gone — the etch bench (and its 3D pane) live in tab 1,
 * booted once by app.js, so only the SVG case remains.
 */
import { $ } from '../utils/dom.js';
import { buildTrace } from '../trace/build-svg.js';

export function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      $(`view-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'svg') buildTrace();
    });
  });
}
