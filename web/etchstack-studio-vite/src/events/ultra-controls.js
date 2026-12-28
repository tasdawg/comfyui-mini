/**
 * Ultra detail wiring (D-34) — the "Depth-layered ultra" switch in the Laser
 * Dither & Halftone card arms the chain; the Ultra Detail sliders/select in
 * the Depth Map card tune it (debounced recombine — a 2× grid pass is a few
 * million pixels); the 16-bit button exports the combined field as a height
 * PNG for LightBurn / acid-depth reference.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { showToast } from '../ui/toast.js';
import { downloadBlob } from '../utils/download.js';
import { refreshUltra } from '../depth/ultra.js';
import { encodeGray16 } from '../depth/png16.js';

export function initUltraControls() {
  const enable = $('ultraEnable');
  if (!enable) return; // markup absent

  const syncEnable = () => {
    refreshUltra();
    if (state.ultra.on && !state.depth.raw) {
      showToast('Ultra armed — run depth for the macro base (micro-only until then).');
    }
  };
  enable.addEventListener('change', () => {
    state.ultra.on = enable.checked;
    syncEnable();
  });

  // debounced recombine while dragging the tuning sliders
  let timer = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refreshUltra, 120);
  };

  const hires = $('ultraHires');
  if (hires) hires.addEventListener('change', () => {
    state.ultra.hires = Number(hires.value);
    refreshUltra();
  });

  const slider = (id, apply, fmt) => {
    const el = $(id);
    const lab = $(`${id}Val`);
    if (!el) return;
    const show = () => { if (lab) lab.textContent = fmt(Number(el.value)); };
    el.addEventListener('input', () => { apply(Number(el.value)); show(); schedule(); });
    show();
  };
  slider('ultraWeight', v => { state.ultra.depthWeight = v / 100; }, v => `${v}%`);
  slider('ultraDetail', v => { state.ultra.detail = v / 100; }, v => `${v}%`);
  slider('ultraEdge', v => { state.ultra.edgeGain = v / 100; }, v => (v / 100).toFixed(2));
  slider('ultraMicro', v => { state.ultra.microScale = v / 100; }, v => `${(v / 100).toFixed(2)}×`);

  const exp = $('ultraExport16');
  if (exp) exp.addEventListener('click', async () => {
    const u = state.ultra;
    if (!u.field) { showToast('No ultra field yet — arm Depth-layered ultra first.'); return; }
    exp.disabled = true;
    try {
      const blob = await encodeGray16(u.w, u.h, u.field);
      downloadBlob(blob, `ultra-${u.w}x${u.h}-16bit.png`);
    } finally {
      exp.disabled = false;
    }
  });

  // paint the initial badge/thumb state
  refreshUltra();
}