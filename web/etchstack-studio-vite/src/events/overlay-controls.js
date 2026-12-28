/**
 * 3D overlay controls (D-28) — the "3D" toggle in the first section's stage
 * bar and the close button on the floating overlay panel. The overlay module
 * itself owns the lazy three.js chunk.
 */
import { $ } from '../utils/dom.js';
import { setOverlay3D, isOverlay3DOn } from '../three/overlay3d.js';

export function initOverlayControls() {
  const btn = $('overlay3dBtn');
  if (!btn) return;
  btn.addEventListener('click', () => setOverlay3D(!isOverlay3DOn()));
  const close = $('overlay3dClose');
  if (close) close.addEventListener('click', () => setOverlay3D(false));
}