/**
 * 3D scene bootstrap (D-20) — the lazy three.js chunk. three.js and its
 * OrbitControls are dynamic-imported the first time the 3D tab is opened, so
 * the initial bundle never pays for them.
 *
 * Rendering is on-demand: every orbit/zoom fires OrbitControls' "change"
 * event which schedules a single frame, so tab 1 stays cheap. Scene units are
 * millimetres; the plate sits at y=0 with etched areas sinking below it.
 */
let ctx = null;   // { THREE, controls, scene, camera, renderer }
let frameQueued = false;

export function getCtx() {
  return ctx;
}

export async function initScene(canvas) {
  if (ctx) return ctx;
  const [t, orbit, env] = await Promise.all([
    import('three'),
    import('three/addons/controls/OrbitControls.js'),
    import('three/addons/environments/RoomEnvironment.js'),
  ]);
  const THREE = t;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c0c0e);
  scene.fog = new THREE.Fog(0x0c0c0e, 900, 2600);

  const camera = new THREE.PerspectiveCamera(38, 1, 1, 6000);
  camera.position.set(0, 300, 460);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  // filmic roll-off keeps the plate from blowing out to white (D-25)
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  // image-based lighting: without an environment, metalness ~0.85 steel
  // renders near-black under direct lights only (the knife flats went dark)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new env.RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const controls = new orbit.OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.target.set(0, 0, 0);
  controls.maxDistance = 3000;
  controls.minDistance = 60;

  const hemi = new THREE.HemisphereLight(0x9aa7b8, 0x0a0a0c, 0.45);
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(320, 520, 240);
  const rim = new THREE.DirectionalLight(0x8fb4ff, 0.4);
  rim.position.set(-420, 220, -320);
  scene.add(hemi, key, rim);

  controls.addEventListener('change', requestFrame);
  ctx = { THREE, scene, camera, renderer, controls };
  return ctx;
}

export function resizeScene(width, height) {
  if (!ctx) return;
  const { camera, renderer } = ctx;
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
  requestFrame();
}

export function requestFrame() {
  if (!ctx || frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    if (!ctx) return;
    ctx.controls.update();
    ctx.renderer.render(ctx.scene, ctx.camera);
  });
}

/** Frame the whole plate: camera pulled back by the plate's diagonal. */
export function frameView(plateW, plateH) {
  if (!ctx) return;
  const { camera, controls } = ctx;
  const d = Math.hypot(plateW, plateH);
  camera.position.set(d * 0.55, d * 0.62, d * 0.95);
  controls.target.set(0, 0, 0);
  controls.update();
  requestFrame();
}

/** Frame an arbitrary object by its bounding sphere, keeping the current
 *  view direction (used for the knife preview, whose silhouette is wide). */
export function frameObject(obj, margin = 1.3) {
  if (!ctx) return;
  const { THREE, camera, controls } = ctx;
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) * 0.62 + size.length() * 0.18;
  const dist = (radius / Math.tan((camera.fov * Math.PI) / 360)) * margin;
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-6) dir.set(0.4, 0.5, 1);
  dir.normalize();
  camera.position.copy(center).add(dir.multiplyScalar(dist));
  controls.target.copy(center);
  controls.update();
  requestFrame();
}
