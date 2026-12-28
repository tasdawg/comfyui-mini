/**
 * 3D relief overlay for the first section (D-28) — a small floating 3D
 * window that stays live while the user edits Tone & Relief / layers in
 * tab 1, so the etch result can be checked "as we go". It owns its own
 * renderer + scene (the tab-3 bench keeps its own); the three.js chunk is
 * only fetched when the overlay is first switched on, and it renders on
 * demand (no animation loop). Source is the tab-1 etch-pass terraces, so
 * every pipeline run refreshes it.
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { reliefSource, buildReliefMesh } from './relief-mesh.js';

let ctx = null;   // { THREE, renderer, scene, camera }
let root = null;
let on = false;
let timer = 0;

export function isOverlay3DOn() { return on; }

export async function setOverlay3D(v) {
  on = v;
  const panel = $('overlay3dPanel');
  if (panel) panel.hidden = !v;
  const btn = $('overlay3dBtn');
  if (btn) btn.setAttribute('aria-pressed', String(v));
  if (!v) return;
  if (!ctx) {
    const [t, env] = await Promise.all([
      import('three'),
      import('three/addons/environments/RoomEnvironment.js'),
    ]);
    const canvas = $('overlay3dCanvas');
    const renderer = new t.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(canvas.width, canvas.height, false);
    renderer.toneMapping = t.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const scene = new t.Scene();
    scene.background = new t.Color(0x0c0c0e);
    // same metal recipe as the bench: IBL + tamed lights + filmic roll-off
    const pmrem = new t.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new env.RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const hemi = new t.HemisphereLight(0x9aa7b8, 0x0a0a0c, 0.45);
    const key = new t.DirectionalLight(0xffffff, 1.1);
    key.position.set(320, 520, 240);
    scene.add(hemi, key);
    const camera = new t.PerspectiveCamera(38, canvas.width / Math.max(1, canvas.height), 1, 6000);
    ctx = { THREE: t, renderer, scene, camera };
  }
  rebuildOverlay();
}

/** Debounced refresh — pipeline runs fire every slider tick. */
export function updateOverlay3D() {
  if (!on) return;
  clearTimeout(timer);
  timer = setTimeout(rebuildOverlay, 250);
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

export function rebuildOverlay() {
  if (!ctx || !on) return;
  const { THREE, renderer, scene, camera } = ctx;
  if (root) { scene.remove(root); disposeDeep(root); root = null; }
  const src = reliefSource('layers');
  const status = $('overlay3dStatus');
  if (!src) {
    if (status) status.textContent = 'No etch passes yet — adjust Tone & Relief.';
    renderer.render(scene, camera);
    return;
  }
  const t3 = state.three3d;
  const plateW = t3.plateMm;
  // half the bench resolution — the overlay is a glance, not the exhibit
  const seg = Math.max(64, Math.min(192, Math.round(state.detailCap / 3)));
  const mesh = buildReliefMesh(THREE, src, { plateW, depthMm: t3.depthMm, seg });
  root = new THREE.Group();
  root.add(mesh);
  scene.add(root);
  const plateH = plateW * (src.h / src.w);
  const d = Math.hypot(plateW, plateH);
  camera.position.set(d * 0.5, d * 0.58, d * 0.85);
  camera.lookAt(0, 0, 0);
  if (status) status.textContent = `live · ${src.label} · background deepest`;
  renderer.render(scene, camera);
}