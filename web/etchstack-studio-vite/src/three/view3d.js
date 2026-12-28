/**
 * 3D view orchestrator (D-20) — owns the scene contents, not three.js itself
 * (scene.js does that). `show3DView()` is called by the tab router the first
 * time tab 3 opens (lazy three.js chunk) and on every later switch; it
 * rebuilds the scene from `state.three3d`:
 *
 *   relief mode: heightfield plate (etch-pass terraces or DA V2 depth) with
 *     the chosen knife laid on it at true millimetre scale as a depth/size
 *     reference, optional wireframe overlay, invert, plate-size + relief-depth
 *     sliders.
 *   knife mode: the same design displaced into the blade's flats (Damascus
 *     preview), knife selector switches the silhouette.
 *
 * Rebuilds are idempotent: the previous root group is disposed and replaced.
 * While the tab is hidden nothing renders (scene.js draws on demand only).
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { initScene, resizeScene, requestFrame, frameView, frameObject, getCtx } from './scene.js';
import { reliefSource, buildReliefMesh, buildWireframeOverlay, reliefSegments } from './relief-mesh.js';
import { buildKnife, KNIFE_VARIANTS } from './knife-models.js';
import { buildKnifePreview } from './knife-preview.js';

let root = null;          // current THREE.Group in the scene
let ready = false;
let resizeObs = null;

export function is3DReady() {
  return ready;
}

function disposeDeep(obj) {
  obj.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => m.dispose());
    }
  });
}

function setStatus(text) {
  const el = $('view3dStatus');
  if (el) el.textContent = text;
}

/** Lay the knife flat on the plate, blade centred over the plate centre.
 *  After Rx(-90°) the blade's local +y (height) maps to world -z and its
 *  thickness (local z) becomes vertical, so we offset by the blade bbox mid
 *  to centre it on the plate centre line and lift it clear of the surface. */
function placeReferenceKnife(THREE, knife, depthMm, invert) {
  knife.rotation.x = -Math.PI / 2;
  const blade = knife.children.find(c => c.userData.isBlade);
  if (!blade) return knife;
  blade.geometry.computeBoundingBox();
  const bb = blade.geometry.boundingBox;
  const midY = (bb.min.y + bb.max.y) / 2;
  knife.position.set(
    -(bb.min.x + bb.max.x) / 2,
    (invert ? depthMm : 0) + 2.2,
    midY
  );
  return knife;
}

export async function show3DView() {
  const canvas = $('view3dCanvas');
  if (!canvas) return;
  try {
    await initScene(canvas);
  } catch (err) {
    setStatus(`3D unavailable: ${(err && err.message) || err}`);
    return;
  }
  ready = true;
  const hold = $('view3dHold');
  if (hold && !resizeObs) {
    resizeObs = new ResizeObserver(() => {
      const r = hold.getBoundingClientRect();
      resizeScene(Math.max(2, r.width), Math.max(2, r.height));
    });
    resizeObs.observe(hold);
  }
  const r = hold ? hold.getBoundingClientRect() : { width: 800, height: 500 };
  resizeScene(Math.max(2, r.width), Math.max(2, r.height));
  rebuild3D();
}

/** Rebuild the scene contents from state.three3d. Safe to call any time.
 *  `opts.reframe === false` keeps the current camera (used by the D-24 live
 *  sim sync, which must not reset the view while the user is etching). */
export function rebuild3D(opts = {}) {
  const reframe = opts.reframe !== false;
  const ctx = getCtx();
  if (!ready || !ctx) return;
  const { THREE, scene } = ctx;
  const t3 = state.three3d;

  if (root) { scene.remove(root); disposeDeep(root); root = null; }
  root = new THREE.Group();

  const src = reliefSource(t3.mode);
  if (!src) {
    setStatus(t3.mode === 'depth'
      ? 'No depth map yet — run depth in Tab 1 (or switch the source to Layers).'
      : t3.mode === 'ultra'
        ? 'Ultra field not ready — arm Depth-layered ultra (Laser Dither card) and run depth.'
        : t3.mode === 'sim'
          ? 'No hand-etched plate yet — burn or scratch on the plate first.'
          : 'No etch passes yet — run the pipeline in Tab 1.');
    scene.add(root);
    requestFrame();
    return;
  }

  if (t3.view === 'knife') {
    const knife = buildKnifePreview(THREE, src, { knife: t3.knife, depthMm: t3.depthMm });
    root.add(knife);
    if (reframe) frameObject(knife, 1.15);
    const label = KNIFE_VARIANTS.find(v => v.id === t3.knife);
    setStatus(`Knife preview — ${(label && label.label) || t3.knife} · design: ${src.label} · relief ±${(Math.min(t3.depthMm, 4) * 0.5).toFixed(1)} mm on the flats`);
  } else {
    // D-35: on non-sim sources the hand-etched plate overlays the relief as a
    // live sink (sim mode already IS the plate field — no double count)
    const plate = t3.mode !== 'sim' && state.sim.etch ? state.sim : null;
    const mesh = buildReliefMesh(THREE, src, {
      plateW: t3.plateMm, depthMm: t3.depthMm, seg: reliefSegments(), etch: plate,
    });
    root.add(mesh);
    if (t3.wireframe) root.add(buildWireframeOverlay(THREE, src, { plateW: t3.plateMm, depthMm: t3.depthMm, seg: reliefSegments(), etch: plate }));
    if (t3.showKnife) {
      const knife = buildKnife(THREE, t3.knife);
      placeReferenceKnife(THREE, knife, t3.depthMm, t3.invert);
      root.add(knife);
    }
    if (reframe) frameView(t3.plateMm, mesh.userData.plateH);
    const label = KNIFE_VARIANTS.find(v => v.id === t3.knife);
    setStatus(`${t3.plateMm} × ${mesh.userData.plateH.toFixed(0)} mm plate · ${src.label} · relief ${t3.depthMm.toFixed(1)} mm${t3.showKnife ? ` · reference: ${(label && label.label) || t3.knife}` : ''}`);
  }

  scene.add(root);
  requestFrame();
}