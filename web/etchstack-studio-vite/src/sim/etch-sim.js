/**
 * Hand-etch simulator (D-23, D-24) — the tab-3 "plate" that behaves like hand
 * etching on a drawing canvas. White resist-coated canvas; the burn tool
 * (volt × amp meters) bites darker and deeper wherever you drag — repeated
 * passes accumulate, never flat-max — while scratch (or Auto scratch) clears
 * the selected tab-1 stencil's hatch away to expose bare metal, and the paint
 * brush lays freehand ink over the plate. "Print composite" stamps the tab-1
 * Composite Color-Masked Stencil Canvas onto the plate. The accumulated etch
 * field feeds the 3D relief as the default design source (D-24), rebuilding
 * live while you etch.
 *
 * Pixel fields at proc resolution (see state.sim): base (printed composite
 * RGB, null = white plate), etch (Float32 accumulated depth), scratched
 * (Uint8 exposed-metal mask), paint + paintMask (freehand ink). Surface order
 * when rendering: scratched steel > paint > printed composite > white resist,
 * then etch darkening, then the scratch-target hatch tint.
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { notifySimRealloc } from './history.js';

const STEEL = [154, 160, 168];    // bare metal, matches relief-mesh's STEEL

/** (Re)allocate the pixel fields when they don't match the proc size yet.
 *  Returns true when fresh buffers were made (plate reset to white). */
export function ensureSimBuffers() {
  const s = state.sim;
  const w = state.procWidth, h = state.procHeight;
  if (s.w === w && s.h === h && s.etch) return false;
  s.w = w; s.h = h;
  s.base = null;
  s.etch = new Float32Array(w * h);
  s.scratched = new Uint8Array(w * h);
  s.paint = new Uint8Array(w * h * 3);
  s.paintMask = new Uint8Array(w * h);
  return true;
}

/** Wipe the plate back to a white resist-coated surface. */
export function resetSimPlate() {
  const s = state.sim;
  if (!s.etch) return;
  s.base = null;
  s.etch.fill(0);
  s.scratched.fill(0);
  s.paintMask.fill(0);
  renderSim();
}

/** Nearest-sample of the ultra field at proc pixel i (D-34 plate drive). */
function ultraAtProc(i, w, h) {
  const u = state.ultra;
  if (!u.field) return 0;
  const x = i % w, y = (i / w) | 0;
  const sx = Math.min(u.w - 1, Math.floor(x * u.w / w));
  const sy = Math.min(u.h - 1, Math.floor(y * u.h / h));
  return u.field[sy * u.w + sx];
}

/** Stamp the live tab-1 composite canvas onto the plate as the resist image.
 *  D-34: while the ultra chain is armed the print drives off the combined
 *  hires field instead — the steel→highlight ramp of the 3D ultra source. */
export function printComposite() {
  const fresh = ensureSimBuffers();
  const s = state.sim;
  if (fresh) notifySimRealloc();   // old-size snapshots can't restore (D-31)
  if (state.ultra.on && state.ultra.field) {
    const u = state.ultra;
    const base = new Uint8Array(s.w * s.h * 3);
    for (let y = 0; y < s.h; y++) {
      const sy = Math.min(u.h - 1, Math.floor(y * u.h / s.h));
      for (let x = 0; x < s.w; x++) {
        const sx = Math.min(u.w - 1, Math.floor(x * u.w / s.w));
        const v = u.field[sy * u.w + sx];
        const i = y * s.w + x;
        base[i * 3] = Math.round(104 + (238 - 104) * v);
        base[i * 3 + 1] = Math.round(110 + (242 - 110) * v);
        base[i * 3 + 2] = Math.round(118 + (246 - 118) * v);
      }
    }
    s.base = base;
    renderSim();
    return true;
  }
  const src = $('mainCanvas');
  if (!src || !src.width) return false;
  const img = src.getContext('2d').getImageData(0, 0, s.w, s.h).data;
  const base = new Uint8Array(s.w * s.h * 3);
  for (let i = 0, p = 0; i < s.w * s.h; i++, p += 4) {
    base[i * 3] = img[p]; base[i * 3 + 1] = img[p + 1]; base[i * 3 + 2] = img[p + 2];
  }
  s.base = base;
  renderSim();
  return true;
}

/** Iterate a gaussian-ish disc brush around (cx, cy) with radius r. */
function brushDisc(cx, cy, r, fn) {
  const s = state.sim;
  if (!s.etch) return;
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(s.w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(s.h - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    const row = y * s.w;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      fn(row + x, Math.exp(-d2 / (r2 * 0.35)));
    }
  }
}

/** Burn brush: rate scaled by the volt × amp setting — the higher the meters,
 *  the darker the bite — and cumulative with diminishing returns. D-39: paint
 *  is resist; the burn NEVER bites paint. Scratched (bare) metal bites faster.
 *  D-39b: the burn obeys the projected stencil mask too — same template rule
 *  as scratch, stay within the lines (the red hatch marks the blocked zone). */
export function burnAt(cx, cy) {
  const s = state.sim;
  const power = (s.volts / 30) * (s.amps / 10);   // 0..1
  if (power <= 0) return;
  const mask = activeMask();
  brushDisc(cx, cy, s.brushSize, (i, fall) => {
    if (s.paintMask[i]) return;                   // D-39: paint stops the etch
    if (mask && !mask[i]) return;                 // D-39b: outside the lines — no bite
    const bare = s.scratched[i] ? 1.8 : 1;        // exposed metal bites faster
    const rate = 0.04 + 0.16 * power;             // meters drive the darkness
    s.etch[i] = Math.min(1.6, s.etch[i] + rate * fall * bare * (1 - s.etch[i] * 0.5));
  });
  queueRender();
}

/** Scratch brush: clears the resist to expose metal (etched bites stay).
 *  D-39: two hard rules — never scratch away paint, and never scratch outside
 *  the projected layer mask (the mask is the template; stay within the lines). */
export function scratchAt(cx, cy) {
  const s = state.sim;
  const mask = activeMask();
  brushDisc(cx, cy, s.brushSize, i => {
    if (s.paintMask[i]) return;                   // paint stays put
    if (mask && !mask[i]) return;                 // outside the projected mask — no scratch
    s.scratched[i] = 1;
  });
  queueRender();
}

/** Paint brush: lays freehand ink (colour from the toolbar) over the plate. */
export function paintAt(cx, cy) {
  const s = state.sim;
  const [r, g, b] = hexRgb(s.paintColor);
  brushDisc(cx, cy, s.brushSize, (i, fall) => {
    const p = i * 3;
    const a = Math.min(1, fall * 1.4);            // soft edge, solid core
    s.paint[p]     = s.paint[p]     + (r - s.paint[p]) * a;
    s.paint[p + 1] = s.paint[p + 1] + (g - s.paint[p + 1]) * a;
    s.paint[p + 2] = s.paint[p + 2] + (b - s.paint[p + 2]) * a;
    if (a > 0.05) s.paintMask[i] = 1;
  });
  queueRender();
}

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The selected pass's mask, clamped into range (layer count can shrink). */
function activeMask() {
  const masks = state.layerMasks;
  if (!masks.length) return null;
  return masks[Math.min(Math.max(0, state.sim.stencil), masks.length - 1)];
}

/** D-39: project a tab-1 layer as the simulator's stencil pass — its mask
 *  becomes the scratch template (hatch preview + the within-the-lines rule).
 *  Returns the projected index, or -1 when there are no masks yet. */
export function projectStencilPass(idx) {
  const masks = state.layerMasks;
  if (!masks.length) return -1;
  state.sim.stencil = Math.min(Math.max(0, idx), masks.length - 1);
  renderHatch();
  renderSim();
  return state.sim.stencil;
}

/** D-35: the pass's OWN band — its mask minus the previous pass's mask
 *  (`mask_i & !mask_{i-1}`). In cumulative mode the nested masks make this the
 *  ring between the two cutoffs (pass 01 inks the subject/outline, the last
 *  pass the outermost wash); in isolated mode the masks are already disjoint,
 *  so the band is the mask itself. Painting / scratching the band instead of
 *  the whole complement is what lets every layer stay visible as the sequence
 *  burns layer-by-layer over the next — the etch field still bites the
 *  complement (D-27), so the background ends up the deepest bitten area. */
export function passBand(idx) {
  const masks = state.layerMasks;
  const N = state.layers.length;
  if (!masks.length || !N) return null;
  const i0 = Math.min(Math.max(0, idx), masks.length - 1);
  const cur = masks[i0];
  const prev = i0 > 0 ? masks[i0 - 1] : null;
  const band = new Uint8Array(cur.length);
  for (let i = 0; i < band.length; i++) {
    if (!cur[i]) continue;                     // outside this pass's mask
    if (prev && prev[i]) continue;             // deeper pass owns it already
    band[i] = 1;
  }
  return band;
}

/** One-shot: scratch the pass's band away.
 *  D-35: the band (not the whole complement) so earlier layers' work stays
 *  visible when the sequence burns layer-by-layer; D-27 still holds for the
 *  etch field — the background ends up the deepest bitten area. */
export function autoScratchHatch() {
  const s = state.sim;
  const band = passBand(state.sim.stencil);
  if (!band || !s.etch) return false;
  // D-39: auto-scratch obeys the same rules — paint is never scratched away
  for (let i = 0; i < band.length; i++) if (band[i] && !s.paintMask[i]) s.scratched[i] = 1;
  queueRender();
  return true;
}

/** Paint step: lay the layer's ink on its OWN band (D-35) so each pass reads
 *  as its own ring on the plate instead of overwriting the previous passes. */
export function paintPass(idx) {
  const s = state.sim;
  const band = passBand(idx);
  if (!band || !s.paint) return false;
  const i0 = Math.min(Math.max(0, idx), state.layers.length - 1);
  const layer = state.layers[i0];
  if (!layer) return false;
  const [r, g, b] = hexRgb(layer.color);
  for (let i = 0; i < band.length; i++) if (band[i]) {
    const p = i * 3;
    s.paint[p] = r; s.paint[p + 1] = g; s.paint[p + 2] = b;
    s.paintMask[i] = 1;
  }
  queueRender();
  return true;
}

/** Etch step: electrically burn the pass's bite area (complement, D-27) —
 *  a stronger bite than the manual brush so one run deepens the pass. */
export function etchPass(idx) {
  const s = state.sim;
  const masks = state.layerMasks;
  if (!masks.length || !s.etch) return false;
  const i0 = Math.min(Math.max(0, idx), masks.length - 1);
  const mask = masks[i0];
  if (!mask) return false;
  const power = 0.35 + (s.volts / 30) * (s.amps / 10);   // bath strength 0.35..1.35
  // D-34: with the ultra chain armed the bite is depth-modulated — deep, flat
  // background (low field height) takes the most metal, raised form less.
  const ultra = state.ultra.on && state.ultra.field;
  for (let i = 0; i < mask.length; i++) if (!mask[i] && !s.paintMask[i]) {
    // D-39: paint is resist — the bath can't bite painted pixels either
    const room = ultra ? 0.25 + 0.75 * (1 - ultraAtProc(i, s.w, s.h)) : 1;
    s.etch[i] = Math.min(1.6, s.etch[i] + 0.45 * power * room * (1 - s.etch[i] * 0.5));
  }
  queueRender();
  return true;
}

let renderQueued = false;
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderSim(); });
}

/** Per-pixel plate render: scratched steel > paint > printed composite >
 *  white resist, darkened by accumulated etch; diagonal hatch tint over the
 *  stencil while the scratch tool is armed. */
export function renderSim() {
  const cv = $('simCanvas');
  const s = state.sim;
  if (!cv || !s.etch) return;
  if (cv.width !== s.w || cv.height !== s.h) { cv.width = s.w; cv.height = s.h; }
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(s.w, s.h);
  const d = img.data;
  // D-39b: both template-gated tools (scratch AND burn) show the red
  // blocked-zone hatch outside the projected mask while armed.
  const mask = (state.sim.tool === 'scratch' || state.sim.tool === 'burn') ? activeMask() : null;
  const w = s.w;
  for (let i = 0, p = 0; i < s.etch.length; i++, p += 4) {
    let r, g, b;
    if (s.scratched[i]) { r = STEEL[0]; g = STEEL[1]; b = STEEL[2]; }
    else if (s.paintMask[i]) { r = s.paint[i * 3]; g = s.paint[i * 3 + 1]; b = s.paint[i * 3 + 2]; }
    else if (s.base) { r = s.base[i * 3]; g = s.base[i * 3 + 1]; b = s.base[i * 3 + 2]; }
    else { r = g = b = 250; }
    if (mask && !mask[i] && (((i % w) + ((i / w) | 0)) % 7) < 2) { r = 205; g = 60; b = 60; }
    // D-39: paint is resist — the etch field can never darken paint; scratched
    // steel and resist do darken with accumulated bite.
    const k = s.paintMask[i] ? 1 : 1 - Math.min(1, s.etch[i]) * 0.88;
    d[p] = r * k; d[p + 1] = g * k; d[p + 2] = b * k; d[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  renderHatch(); // keep the preview card in sync with the mask on every repaint
}

/** Hatch preview card: the selected pass's mask as scratch-target hatching.
 *  Hidden while the preview is toggled off (D-39). */
export function renderHatch() {
  const cv = $('simHatchCanvas');
  if (!cv) return;
  if (!state.sim.hatchVisible) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.fillStyle = '#f8f8fa';
  ctx.fillRect(0, 0, W, H);
  const mask = activeMask();
  if (!mask) return;
  const w = state.procWidth, h = state.procHeight;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(h - 1, Math.floor(y * h / H));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(w - 1, Math.floor(x * w / W));
      const p = (y * W + x) * 4;
      if (mask && !mask[sy * w + sx]) {
        const hatch = ((x + y) % 6) < 2;
        d[p] = hatch ? 220 : 120; d[p + 1] = hatch ? 60 : 26; d[p + 2] = hatch ? 60 : 30; d[p + 3] = 255;
      } else { d[p] = 248; d[p + 1] = 248; d[p + 2] = 250; d[p + 3] = 255; }
    }
  }
  ctx.putImageData(img, 0, 0);
}
