/**
 * Etch-plate edit history (D-31) — a running timeline of every plate edit
 * (burn / scratch / paint strokes, auto steps, whole-image run, print,
 * clear) so the user can step back and forth or jump to any earlier point
 * ("go back in time").
 *
 * Model: `state.sim.history` is a chronological list of entries
 * `{ label, time, snap }` where `snap` is a full copy of the plate pixel
 * fields (etch / scratched / paint / paintMask / base) at that point in
 * time, and `state.sim.historyPos` is the index of the state currently on
 * the plate. Undo/redo/time-travel restore a snapshot and re-render; a new
 * edit while stood in the past truncates the future, exactly like any
 * editor's undo stack. The stack is capped (oldest entries drop off).
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { renderSim, renderHatch } from './etch-sim.js';
import { rebuild3D, is3DReady } from '../three/view3d.js';

const CAP = 16;   // plate snapshots are ~12 bytes/px; keep the stack bounded

function capture() {
  const s = state.sim;
  return {
    etch: s.etch ? s.etch.slice() : null,
    scratched: s.scratched ? s.scratched.slice() : null,
    paint: s.paint ? s.paint.slice() : null,
    paintMask: s.paintMask ? s.paintMask.slice() : null,
    base: s.base ? s.base.slice() : null,
  };
}

function restore(snap) {
  const s = state.sim;
  if (!snap || !snap.etch || !s.etch || snap.etch.length !== s.etch.length) return false;
  s.etch.set(snap.etch);
  s.scratched.set(snap.scratched);
  s.paint.set(snap.paint);
  s.paintMask.set(snap.paintMask);
  if (snap.base) {
    if (!s.base || s.base.length !== snap.base.length) s.base = new Uint8Array(snap.base.length);
    s.base.set(snap.base);
  } else {
    s.base = null;
  }
  return true;
}

/** Wipe the stack and start fresh (new image / first boot). */
export function resetHistory(label = 'Plate ready') {
  state.sim.history = [];
  state.sim.historyPos = -1;
  pushHistory(label);
}

/** Called when the plate buffers were reallocated (size change): snapshots
 *  of the old size can no longer restore — drop them (or start over). */
export function notifySimRealloc() {
  const s = state.sim;
  if (!s.etch) return;
  s.history = s.history.filter(h => h.snap.etch && h.snap.etch.length === s.etch.length);
  if (!s.history.length) { resetHistory('Plate reallocated'); return; }
  s.historyPos = Math.min(s.historyPos, s.history.length - 1);
  renderHistory();
}

/** Record the current plate state as the next point in time. */
export function pushHistory(label) {
  const s = state.sim;
  if (!s.etch) return;
  const h = s.history;
  if (s.historyPos < h.length - 1) h.length = s.historyPos + 1;  // discard the future
  h.push({ label, time: Date.now(), snap: capture() });
  s.historyPos = h.length - 1;
  if (h.length > CAP) { h.shift(); s.historyPos--; }
  renderHistory();
}

function afterTravel() {
  renderSim();
  renderHatch();
  renderHistory();
  if (is3DReady() && state.three3d.mode === 'sim') {
    clearTimeout(afterTravel._t);
    afterTravel._t = setTimeout(() => {
      if (is3DReady() && state.three3d.mode === 'sim') rebuild3D({ reframe: false });
    }, 200);
  }
}

export function undoSim() {
  const s = state.sim;
  if (s.historyPos > 0) { s.historyPos--; if (restore(s.history[s.historyPos].snap)) afterTravel(); }
}

export function redoSim() {
  const s = state.sim;
  if (s.historyPos < s.history.length - 1) { s.historyPos++; if (restore(s.history[s.historyPos].snap)) afterTravel(); }
}

export function jumpHistory(k) {
  const s = state.sim;
  if (k >= 0 && k < s.history.length && k !== s.historyPos) {
    s.historyPos = k;
    if (restore(s.history[k].snap)) afterTravel();
  }
}

/* ---------- UI ---------- */

function fmtTime(t) {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function renderHistory() {
  const s = state.sim;
  const list = $('simHistoryList');
  const count = $('simHistoryCount');
  const undoBtn = $('simUndoBtn'), redoBtn = $('simRedoBtn');
  if (count) count.textContent = `${s.history.length} edit${s.history.length === 1 ? '' : 's'}`;
  if (undoBtn) undoBtn.disabled = s.historyPos <= 0;
  if (redoBtn) redoBtn.disabled = s.historyPos >= s.history.length - 1;
  if (!list) return;
  list.innerHTML = '';
  s.history.forEach((h, k) => {
    const row = document.createElement('button');
    row.className = 'hist-row' + (k === s.historyPos ? ' active' : '') + (k > s.historyPos ? ' future' : '');
    row.dataset.hist = String(k);
    row.innerHTML = `<span>${fmtTime(h.time)}</span><em>${h.label}</em>`;
    list.appendChild(row);
  });
  const cur = list.querySelector('.hist-row.active');
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}

export function initSimHistory() {
  const undoBtn = $('simUndoBtn'), redoBtn = $('simRedoBtn');
  if (undoBtn) undoBtn.addEventListener('click', undoSim);
  if (redoBtn) redoBtn.addEventListener('click', redoSim);
  const list = $('simHistoryList');
  if (list) list.addEventListener('click', e => {
    const row = e.target.closest('[data-hist]');
    if (row) jumpHistory(Number(row.dataset.hist));
  });
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { undoSim(); e.preventDefault(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { redoSim(); e.preventDefault(); }
  });
  renderHistory();
}