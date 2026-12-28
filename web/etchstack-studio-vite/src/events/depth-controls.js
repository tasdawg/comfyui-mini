/**
 * Depth panel controls (D-18) — wiring for the depth column: run button,
 * precision select, develop sliders (rAF-throttled re-render; the bilateral
 * smooth slider is debounced because it is the expensive pass), invert,
 * colour-map + preset selects, auto-run on new images and the three exports.
 * Every state (idle / loading / running / ready / error) flows through
 * state.depth and render-depth.js.
 */
import { $ } from '../utils/dom.js';
import { state } from '../state/state.js';
import { runDepth, cancelDepth, effectiveDtype, warmPipeline } from '../depth/model-runner.js';
import { localWeightsPresent, downloadWeightsToDisk, sizeMb } from '../depth/weights.js';
import { renderDepthView } from '../depth/render-depth.js';
import { exportDepth } from '../depth/export-depth.js';
import { refreshUltra } from '../depth/ultra.js';
import { PRESETS } from '../depth/presets.js';
import { CMAPS } from '../depth/colormaps.js';
import { onSourceImageChange } from '../core/image-events.js';

const DEVELOP_KEYS = ['smooth', 'black', 'white', 'gamma', 'contrast', 'invert'];
let renderPending = false;
let smoothTimer = 0;

function scheduleRender(immediate = false) {
  // D-34: develop changes re-derive the ultra base — keep the combined field live
  if (state.ultra.on) refreshUltra();
  if (immediate) { renderDepthView(); return; }
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => { renderPending = false; renderDepthView(); });
}

function syncDevelopLabels() {
  const d = state.depth.develop;
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  set('depthSmoothVal', d.smooth.toFixed(1));
  set('depthBlackVal', String(d.black));
  set('depthWhiteVal', String(d.white));
  set('depthGammaVal', d.gamma.toFixed(2));
  set('depthContrastVal', String(d.contrast));
}

function syncControlsToState() {
  const d = state.depth.develop;
  const set = (id, v) => { const el = $(id); if (el) el.value = v; };
  set('depthSmooth', d.smooth); set('depthBlack', d.black); set('depthWhite', d.white);
  set('depthGamma', d.gamma); set('depthContrast', d.contrast);
  const inv = $('depthInvert'); if (inv) inv.checked = d.invert;
  const cmap = $('depthCmapSel'); if (cmap) cmap.value = state.depth.cmap;
  const preset = $('depthPresetSel'); if (preset) preset.value = state.depth.preset;
  const dtype = $('depthDtypeSel'); if (dtype) dtype.value = state.depth.dtype;
  const auto = $('depthAutoRun'); if (auto) auto.checked = state.depth.autoRun;
  syncDevelopLabels();
}

async function doRun() {
  const btn = $('depthRunBtn');
  if (btn) btn.disabled = true;
  state.depth.status = 'running';
  state.depth.statusText = `Loading model (${await effectiveDtype()} weights)…`;
  renderDepthView();
  try {
    const res = await runDepth(item => {
      if (item && typeof item.progress === 'number') {
        state.depth.statusText = `Downloading ${item.file || 'weights'} — ${Math.round(item.progress)}%`;
        renderDepthView();
      }
    });
    if (!res) return; // superseded by a newer run
    state.depth.statusText = `Depth ready — ${res.ms} ms on ${res.device} (${res.dtype}, ${res.from}).`;
  } catch (err) {
    state.depth.status = 'error';
    state.depth.statusText = `Depth failed: ${(err && err.message) || err}. WebGPU→WASM fallback already applied — check the network or reload.`;
  } finally {
    if (btn) btn.disabled = false;
    renderDepthView();
    if (state.ultra.on) refreshUltra();   // new base → recombine the ultra field
  }
}

export function initDepthControls() {
  if (!$('depthRunBtn')) return; // panel markup absent

  const cmapSel = $('depthCmapSel');
  if (cmapSel) cmapSel.innerHTML = CMAPS.map(c => `<option value="${c.id}">${c.label}</option>`).join('');
  const presetSel = $('depthPresetSel');
  if (presetSel) {
    presetSel.innerHTML = PRESETS.map(p => `<option value="${p.id}">${p.label}</option>`).join('')
      + '<option value="custom" hidden>Custom</option>';
  }
  syncControlsToState();

  $('depthRunBtn').addEventListener('click', doRun);

  DEVELOP_KEYS.forEach(key => {
    const el = $(`depth${key[0].toUpperCase()}${key.slice(1)}`);
    if (!el) return;
    const handler = () => {
      state.depth.develop[key] = el.type === 'checkbox' ? el.checked : parseFloat(el.value);
      state.depth.preset = 'custom';
      const ps = $('depthPresetSel'); if (ps) ps.value = 'custom';
      syncDevelopLabels();
      if (key === 'smooth') {
        // bilateral pass is O(r²) per pixel: debounce the drag, paint on settle
        clearTimeout(smoothTimer);
        smoothTimer = setTimeout(() => scheduleRender(true), 150);
      } else {
        scheduleRender();
      }
    };
    el.addEventListener('input', handler);
    if (el.type === 'checkbox') el.addEventListener('change', handler);
  });

  if (cmapSel) cmapSel.addEventListener('change', () => {
    state.depth.cmap = cmapSel.value;
    scheduleRender(true);
  });
  if (presetSel) presetSel.addEventListener('change', () => {
    const p = PRESETS.find(x => x.id === presetSel.value);
    if (!p) return;
    state.depth.preset = p.id;
    Object.assign(state.depth.develop, p.develop);
    syncControlsToState();
    scheduleRender(true);
  });
  const auto = $('depthAutoRun');
  if (auto) auto.addEventListener('change', e => { state.depth.autoRun = e.target.checked; });
  const dtype = $('depthDtypeSel');
  if (dtype) dtype.addEventListener('change', e => {
    state.depth.dtype = e.target.value;
    refreshWeightsButton(); // different precision → different onnx file probe
    if (state.depth.raw) doRun(); // weight key changed → reload + re-estimate
  });

  [['depthExport8', '8'], ['depthExport16', '16'], ['depthExportColor', 'color']].forEach(([id, kind]) => {
    const el = $(id);
    if (el) el.addEventListener('click', () => exportDepth(kind));
  });

  // weights download row (D-19): visible only while local weights are missing
  const refreshWeightsButton = async () => {
    const row = $('depthWeightsRow');
    const btn = $('depthWeightsBtn');
    if (!row || !btn) return;
    const dtype = await effectiveDtype();
    const present = await localWeightsPresent(dtype);
    row.hidden = present;
    if (!present) {
      const disk = typeof window.showDirectoryPicker === 'function';
      btn.textContent = disk
        ? `Download weights to project folder (~${sizeMb(dtype)} MB)`
        : `Download weights to browser cache (~${sizeMb(dtype)} MB)`;
    }
  };

  const onWeightsClick = async () => {
    const btn = $('depthWeightsBtn');
    if (!btn) return;
    btn.disabled = true;
    const dtype = await effectiveDtype();
    const say = (msg, pct) => {
      state.depth.statusText = pct ? `${msg} ${pct}%` : msg;
      renderDepthView();
    };
    try {
      if (typeof window.showDirectoryPicker === 'function') {
        try {
          say('Pick the folder to install weights into — da-v2-small is created inside it…');
          await downloadWeightsToDisk(dtype, say);
          state.depth.statusText = 'Weights installed — local-first from now on.';
          await refreshWeightsButton();
        } catch (diskErr) {
          // user cancelled: stop. Any other failure: fall back to cache warm.
          if (diskErr && diskErr.name === 'AbortError') {
            state.depth.statusText = 'Download cancelled.';
          } else {
            say('Folder install unavailable — caching weights in this browser…');
            await warmPipeline(item => {
              if (item && typeof item.progress === 'number') say(`Downloading ${item.file || 'weights'}…`, Math.round(item.progress));
            });
            state.depth.statusText = 'Weights cached in this browser — runs no longer need the network.';
          }
        }
      } else {
        say('Caching weights in this browser…');
        await warmPipeline(item => {
          if (item && typeof item.progress === 'number') say(`Downloading ${item.file || 'weights'}…`, Math.round(item.progress));
        });
        state.depth.statusText = 'Weights cached in this browser — runs no longer need the network.';
      }
      if (state.depth.autoRun || state.depth.raw) doRun();
    } catch (err) {
      state.depth.statusText = `Weight download failed: ${(err && err.message) || err}`;
    } finally {
      btn.disabled = false;
      renderDepthView();
    }
  };

  const weightsBtn = $('depthWeightsBtn');
  if (weightsBtn) weightsBtn.addEventListener('click', onWeightsClick);
  refreshWeightsButton();

  // collapse toggle (D-18): at cramped widths the stencil canvas reclaims the row
  const panelToggle = $('depthPanelToggle');
  const column = document.querySelector('.depth-column');
  if (panelToggle && column) {
    const KEY = 'etchstack_depth_panel_v1';
    let open = true;
    try { open = localStorage.getItem(KEY) !== '0'; } catch (_) { /* private mode */ }
    const apply = () => {
      column.classList.toggle('collapsed', !open);
      panelToggle.setAttribute('aria-pressed', String(open));
      panelToggle.setAttribute('aria-label', open ? 'Collapse depth panel' : 'Expand depth panel');
      panelToggle.title = open ? 'Collapse depth panel' : 'Expand depth panel';
    };
    apply();
    panelToggle.addEventListener('click', () => {
      open = !open;
      apply();
      try { localStorage.setItem(KEY, open ? '1' : '0'); } catch (_) { /* private mode */ }
    });
  }

  onSourceImageChange(() => {
    cancelDepth();
    state.depth.raw = null;
    state.depth.status = 'idle';
    state.depth.statusText = state.depth.autoRun
      ? 'New image loaded — estimating depth…'
      : 'New image loaded — run depth to estimate a map.';
    scheduleRender(true);
    if (state.depth.autoRun) doRun();
  });
}
