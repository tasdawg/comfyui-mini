/**
 * Heightfield relief (D-20) — two sources, one mesh builder:
 *   layers: the etch passes as terraces (background deepest — D-27 flipped
 *           the terrace direction; outline passes stay near the surface),
 *           vertex colours carry each pass's layer colour;
 *   depth:  the DA V2 depth map (developed floats) as smooth relief, coloured
 *           through the panel's current colour map.
 *
 * Semantics: every source exposes `heightAt(t)` in **millimetres at scale 1**
 * (negative = etched/sunk below the plate surface, positive = raised), and the
 * builder multiplies by the Relief-depth slider. Etched areas sink by default —
 * like a real acid bath — and the invert toggle flips the direction.
 * The plate width in mm maps the source image onto a physical plate; the mesh
 * segment count is tied to the app's Detail Resolution select.
 */
import { state } from '../state/state.js';
import { developCached } from '../depth/develop.js';
import { buildLut } from '../depth/colormaps.js';

const STEEL = [104, 110, 118]; // unetched plate surface colour (dark steel, D-25)

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Source descriptor for the current mode, or null when there is nothing to
 * show yet (no quantized passes / no depth run).
 * Fields: w, h, get(u,v)→t∈[0,1], heightAt(t)→mm@scale1, colorAt(t)→[r,g,b],
 * flat (terrace shading vs smooth), label.
 */
export function reliefSource(mode) {
  if (mode === 'sim') {
    const s = state.sim;
    if (!s.etch) return null;
    const w = s.w, h = s.h;
    // accumulated burn depth, clamped to 0..1 for the heightfield.
    // D-39: paint is an absolute resist — the relief reads 0 under paint even
    // if a bite accumulated there before the ink went down (or a history
    // snapshot restored one), so the 3D never shows a burn through the paint.
    const get = (u, v) => {
      const x = Math.min(w - 1, Math.max(0, Math.round(u * (w - 1))));
      const y = Math.min(h - 1, Math.max(0, Math.round(v * (h - 1))));
      const i = y * w + x;
      if (s.paintMask && s.paintMask[i]) return 0;
      return Math.min(1, s.etch[i]);
    };
    const colorAt = t => [
      STEEL[0] + (24 - STEEL[0]) * t,
      STEEL[1] + (22 - STEEL[1]) * t,
      STEEL[2] + (20 - STEEL[2]) * t,
    ];
    // etched bites sink below the plate surface; invert flips like the other sources
    const inv = state.three3d.invert;
    return {
      w, h, get, colorAt, flat: false,
      heightAt: t => (inv ? t : -t),
      label: 'hand-etched sim (burn / scratch / paint)',
    };
  }

  if (mode === 'depth') {
    const d = state.depth;
    if (!d.raw) return null;
    const dev = developCached(d.raw, d.w, d.h, d.develop, d.rawLo, d.rawHi);
    const lut = buildLut(d.cmap);
    const w = d.w, h = d.h;
    const get = (u, v) => {
      const x = Math.min(w - 1, Math.max(0, u * (w - 1)));
      const y = Math.min(h - 1, Math.max(0, v * (h - 1)));
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      const fx = x - x0, fy = y - y0;
      const a = dev[y0 * w + x0], b = dev[y0 * w + x1];
      const c = dev[y1 * w + x0], e = dev[y1 * w + x1];
      return (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
    };
    const colorAt = v => {
      const i = Math.max(0, Math.min(255, Math.round(v * 255))) * 3;
      return [lut[i], lut[i + 1], lut[i + 2]];
    };
    // near = raised by default; invert flips. Centred on the mean height.
    const inv = state.three3d.invert;
    return {
      w, h, get, colorAt, flat: false,
      heightAt: t => (inv ? 0.5 - t : t - 0.5),
      label: 'DA V2 depth map (developed)',
    };
  }

  if (mode === 'ultra') {
    // D-34: the combined hires field — depth macro form + layer micro detail.
    // Heights like the depth source (near = raised), steel → bright highlight
    // ramp so ridges and stipple read under the metal lights.
    const u = state.ultra;
    if (!u.field) return null;
    const w = u.w, h = u.h;
    const get = (uu, vv) => {
      const x = Math.min(w - 1, Math.max(0, uu * (w - 1)));
      const y = Math.min(h - 1, Math.max(0, vv * (h - 1)));
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      const fx = x - x0, fy = y - y0;
      const a = u.field[y0 * w + x0], b = u.field[y0 * w + x1];
      const c = u.field[y1 * w + x0], e = u.field[y1 * w + x1];
      return (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy;
    };
    const colorAt = t => [
      STEEL[0] + (238 - STEEL[0]) * t,
      STEEL[1] + (242 - STEEL[1]) * t,
      STEEL[2] + (246 - STEEL[2]) * t,
    ];
    const inv = state.three3d.invert;
    return {
      w, h, get, colorAt, flat: false,
      heightAt: t => (inv ? 0.5 - t : t - 0.5),
      label: 'ultra field (depth base + layer micro)',
    };
  }

  // layers — terraced etch passes
  const q = state.quantized;
  const N = state.layers.length;
  if (!q || !N) return null;
  const w = state.procWidth, h = state.procHeight;
  const colors = state.layers.map(l => hexRgb(l.color));
  const get = (u, v) => {
    const x = Math.min(w - 1, Math.max(0, Math.round(u * (w - 1))));
    const y = Math.min(h - 1, Math.max(0, Math.round(v * (h - 1))));
    return q[y * w + x] / Math.max(1, N - 1);   // 0 = outline (deepest pass)
  };
  const colorAt = t => {
    const stage = Math.round(t * (N - 1));
    return stage < N - 1 ? colors[stage] : STEEL; // background = bare plate
  };
  // stage 0 (outline) stays at the plate surface; the BACKGROUND (t=1) sinks
  // deepest — D-27 flips the terrace direction the other way round
  const inv = state.three3d.invert;
  return {
    w, h, get, colorAt, flat: true,
    heightAt: t => (inv ? t : -t),   // t=1 (background) → -1 (deepest)
    label: `etch passes (${N} terraces)`,
  };
}

/** Heightfield segment count, tied to the Detail Resolution select. */
export function reliefSegments() {
  return Math.max(96, Math.min(384, Math.round(state.detailCap / 2)));
}

/**
 * Build the relief plate mesh. `opts`: { plateW, depthMm, seg, etch }.
 * `etch` (D-35) is the hand-etch plate state (state.sim) — when given, the
 * accumulated burn field sinks the mesh in real time on top of whatever source
 * is showing, so plate bites grow the depth relief live in every mode.
 * Returns a Mesh centred on the origin, plate surface at y=0, etched areas
 * sinking below it (default).
 */
export function buildReliefMesh(THREE, src, opts) {
  const { plateW, depthMm, seg, etch } = opts;
  const plateH = plateW * (src.h / src.w);
  const geo = new THREE.PlaneGeometry(plateW, plateH, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  // three.js reads the color attribute as LINEAR — convert our sRGB palette
  // so mid-greys don't wash out to white under the lights (D-25)
  const lin = v => Math.pow(v / 255, 2.2);
  const ew = etch ? etch.w : 0, eh = etch ? etch.h : 0;
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const u = x / plateW + 0.5;
    const v = z / plateH + 0.5;
    const t = src.get(u, v);                       // 0..1 source value
    // D-35: plate burn overlays the source as an extra sink (realtime sync).
    // D-39: paint is resist — the overlay bite reads 0 under paint too.
    let bite = 0;
    if (etch && etch.etch && ew > 1 && eh > 1) {
      const ex = Math.min(ew - 1, Math.max(0, Math.round(u * (ew - 1))));
      const ey = Math.min(eh - 1, Math.max(0, Math.round(v * (eh - 1))));
      const ei = ey * ew + ex;
      const painted = etch.paintMask && etch.paintMask[ei];
      bite = painted ? 0 : Math.min(1, etch.etch[ei]) * 0.6;
    }
    pos.setY(i, src.heightAt(t) * depthMm - bite * depthMm);   // mm, negative = sunk
    const [r, g, b] = src.colorAt(t);
    // brushed-steel grain: cheap per-vertex hash, ±5% luminance streaks
    const hsh = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    const n = 1 + ((hsh - Math.floor(hsh)) - 0.5) * 0.10;
    colors[i * 3] = lin(r) * n;
    colors[i * 3 + 1] = lin(g) * n;
    colors[i * 3 + 2] = lin(b) * n;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.85,           // real-metal response under the IBL (D-25)
    roughness: src.flat ? 0.7 : 0.32,
    flatShading: src.flat,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.plateW = plateW;
  mesh.userData.plateH = plateH;
  return mesh;
}

/** Low-res wireframe overlay for the relief (the wireframe-sheet homage). */
export function buildWireframeOverlay(THREE, src, opts) {
  const seg = Math.max(48, Math.min(160, Math.round(opts.seg / 2)));
  const mesh = buildReliefMesh(THREE, src, { ...opts, seg });
  mesh.material = new THREE.MeshBasicMaterial({
    wireframe: true, color: 0x8fb4ff, transparent: true, opacity: 0.28,
    depthTest: true,
  });
  mesh.position.y += 0.06; // avoid z-fighting with the solid surface
  mesh.userData.isOverlay = true;
  return mesh;
}