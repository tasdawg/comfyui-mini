/**
 * Embed the etch bench into tab 1 (D-29) — the stage-bar 3D button moves the
 * whole working bench (Etch Bench card: plate toolbar + split panes + 3D
 * view) into the first tab's stage column, and the Etch Simulator controls
 * card into the LEFT sidebar (D-30), so the hand-etch workflow is reachable
 * without leaving tab 1. Toggling the button off — or navigating to tab 3 —
 * moves everything back to its original slots. The canvases travel with
 * their DOM nodes: the 3D renderer keeps its WebGL context and the
 * ResizeObserver on #view3dHold re-sizes it in the new location.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { show3DView, is3DReady } from '../three/view3d.js';

function benchCard() { return document.querySelector('.view3d-main'); }   // not scoped to #view-3d: it travels
function simCard() { return $('simControlsCard'); }
function tab1LeftSidebar() { return document.querySelector('#view-etch .workbench > aside.sidebar:not(.right)'); }

function syncBtn() {
  const btn = $('embedBenchBtn');
  if (!btn) return;
  btn.classList.toggle('active', state.benchEmbedded);
  btn.setAttribute('aria-pressed', String(state.benchEmbedded));
}

export function embedBench() {
  if (state.benchEmbedded) return;
  const scroll = document.querySelector('#view-etch .stage-scroll');
  const bench = benchCard(), sim = simCard();
  if (!scroll || !bench) return;
  const anchor = $('stageResizer');   // bench lands right under the canvas row
  scroll.insertBefore(bench, anchor);
  const left = tab1LeftSidebar();     // D-30: sim controls ride the left sidebar
  if (sim && left) left.appendChild(sim);
  bench.classList.add('embedded');
  if (sim) sim.classList.add('embedded');
  state.benchEmbedded = true;
  syncBtn();
  if (!is3DReady()) show3DView();   // lazy three.js boot on first embed
  else show3DView();                // re-measure in the new slot
}

export function unembedBench() {
  if (!state.benchEmbedded) return;
  const workbench = document.querySelector('#view-3d .workbench');
  const aside = document.querySelector('#view-3d .sidebar.right');
  const bench = benchCard(), sim = simCard();
  if (!workbench || !bench) return;
  workbench.insertBefore(bench, aside);       // first child of .workbench
  if (sim && aside) aside.appendChild(sim);    // last card of the sidebar
  bench.classList.remove('embedded');
  if (sim) sim.classList.remove('embedded');
  state.benchEmbedded = false;
  syncBtn();
}

export function initBenchEmbed() {
  const btn = $('embedBenchBtn');
  if (!btn) return;
  btn.addEventListener('click', () => state.benchEmbedded ? unembedBench() : embedBench());
  syncBtn();
}