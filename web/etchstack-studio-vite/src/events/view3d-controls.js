/**
 * 3D view controls (D-20) — every input in the tab-3 side panel writes
 * `state.three3d` and asks the orchestrator to rebuild. Sliders are debounced
 * (a 320² relief rebuild is ~100k vertices); selects/checkboxes rebuild at
 * once. Nothing here imports three.js — the orchestrator owns the lazy chunk.
 *
 * A source-image change (header Upload/Sample, reachable from any tab) also
 * rebuilds when the 3D scene is live, so the relief never goes stale.
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { showToast } from '../ui/toast.js';
import { onSourceImageChange } from '../core/image-events.js';
import { rebuild3D, is3DReady } from '../three/view3d.js';
import { refreshUltra } from '../depth/ultra.js';
import { KNIFE_VARIANTS } from '../three/knife-models.js';

export function initView3DControls() {
  const t3 = state.three3d;

  // knife options come from the model catalogue, not hardcoded markup
  const knifeSel = $('view3dKnife');
  if (knifeSel) {
    knifeSel.innerHTML = KNIFE_VARIANTS
      .map(v => `<option value="${v.id}"${v.id === t3.knife ? ' selected' : ''}>${v.label}</option>`)
      .join('');
    knifeSel.value = t3.knife;
  }

  const bind = (id, apply) => {
    const el = $(id);
    if (el) el.addEventListener('change', () => { apply(el); rebuild3D(); });
  };

  bind('view3dMode', el => {
    t3.mode = el.value;
    // D-36: picking the ultra source arms the chain automatically — the
    // checkbox in the Laser Dither card syncs and the hires controls are
    // pointed out, so "Scene → Ultra" is never a dead end.
    if (el.value === 'ultra' && !state.ultra.on) {
      state.ultra.on = true;
      const cb = $('ultraEnable'); if (cb) cb.checked = true;
      refreshUltra();
      showToast('Ultra armed — hires controls: Depth Map card → Ultra Detail.');
    }
  });
  // D-24: the plate and the 3D hold sit side by side in a draggable split —
  // the view select only switches the 3D pane between relief and knife preview.
  bind('view3dView', el => { t3.view = el.value; });
  bind('view3dKnife', el => { t3.knife = el.value; });
  bind('view3dShowKnife', el => { t3.showKnife = el.checked; });
  bind('view3dWireframe', el => { t3.wireframe = el.checked; });
  bind('view3dInvert', el => { t3.invert = el.checked; });

  // sliders: debounced rebuild + live value label
  let sliderTimer = 0;
  const slider = (id, key, fmt) => {
    const el = $(id);
    const lab = $(`${id}Val`);
    if (!el) return;
    const show = () => { if (lab) lab.textContent = fmt(Number(el.value)); };
    el.addEventListener('input', () => {
      t3[key] = Number(el.value);
      show();
      clearTimeout(sliderTimer);
      sliderTimer = setTimeout(rebuild3D, 150);
    });
    show();
  };
  slider('view3dPlate', 'plateMm', v => `${v} mm`);
  slider('view3dDepth', 'depthMm', v => `${v.toFixed(1)} mm`);

  // a new source image invalidates whichever relief source is active
  onSourceImageChange(() => { if (is3DReady()) rebuild3D(); });
}