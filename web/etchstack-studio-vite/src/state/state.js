/**
 * Central mutable singleton — the source IIFE's closure state (etchstack HTML 1049–1102).
 *
 * Differences from source (documented in docs/04-DECISIONS.md):
 *  - `svg` subtree removed            (D-02, SVG section deferred)
 *  - `seqCanvases` removed            (D-06, dead field — never read)
 *  - `workingGray` removed            (D-06/D-07 — was written but never read; the dither
 *                                       now runs per-layer inside core/layer-grey.js)
 *
 * Every module imports this object directly; it is mutated in place, exactly like the source.
 */

export const state = {
  srcCanvas: document.createElement('canvas'),
  procWidth: 480,
  procHeight: 600,
  detailCap: 640,
  gray: null,
  quantized: null,
  layerMasks: [],
  coverage: [],
  histogram: new Uint32Array(256),

  brightness: 0,
  contrast: 18,
  gamma: 1.0,
  edgeBoost: 0,
  blur: 0,
  invert: false,
  dither: 'threshold',
  /* D-37: depth-detail mix (0–100). When > 0 and a depth map exists, the
     developed depthmap's high-frequency detail is added into every pass's
     grey before slicing, so the layer masks follow the depthmap form.
     `depthDetail` holds the proc-resolution detail field (Float32, ~±0.3),
     recomputed by the pipeline on every run. */
  depthMix: 0,
  depthDetail: null,
  etchMode: 'cumulative',
  masterOpacity: 0.78,
  showBase: true,
  soloIndex: -1,

  splitActive: false,
  splitX: 0.5,

  /* Tab 1 canvas viewport pan/zoom (mirrors the trace viewport's zoom/panX/panY) */
  canvasView: { zoom: 1, panX: 0, panY: 0 },

  /* Layer draw/erase edits (D-29). One Uint8Array per layer at proc
     resolution: 0 = untouched, 1 = forced ink (mask on), 2 = forced erase
     (mask off). Applied on top of the sliced masks every pipeline run. */
  layerEdits: [],
  drawMode: false,
  drawTool: 'ink',        // 'ink' | 'erase'
  drawLayer: 0,           // layer index the brush targets
  drawBrush: 14,          // brush radius in canvas pixels

  /* Etch bench embedded into tab 1 via the 3D button (D-29) */
  benchEmbedded: false,

  repaintBetween: [true, true, true],
  layers: [
    { id: 1, threshold: 64,  floor: 0,   graded: false, grade: { brightness: 0, contrast: 18, gamma: 1, edge: 0, smooth: 0, invert: false }, color: '#ff2d55', visible: true, opacity: 1.0 },
    { id: 2, threshold: 128, floor: 64,  graded: false, grade: { brightness: 0, contrast: 18, gamma: 1, edge: 0, smooth: 0, invert: false }, color: '#00a8ff', visible: true, opacity: 1.0 },
    { id: 3, threshold: 192, floor: 128, graded: false, grade: { brightness: 0, contrast: 18, gamma: 1, edge: 0, smooth: 0, invert: false }, color: '#22c55e', visible: true, opacity: 1.0 },
    { id: 4, threshold: 255, floor: 192, graded: false, grade: { brightness: 0, contrast: 18, gamma: 1, edge: 0, smooth: 0, invert: false }, color: '#f59e0b', visible: true, opacity: 1.0 }
  ],

  /* Trace-bitmap tab state (D-12). `markup`/`dxf` are built on demand by
     trace/build-svg.js; stats feed the viewport status line. */
  trace: {
    engine: 'builtin', // 'builtin' (marching squares) | 'potrace' (esm-potrace-wasm, D-14)
    detail: 1.0,
    smooth: 1,
    minArea: 18,
    preserveHoles: true,
    curve: true,
    fillMode: 'filled',
    stroke: 1.0,
    crosshairs: true,
    border: true,
    zoom: 1,
    panX: 0,
    panY: 0,
    markup: '',
    dxf: '',
    stats: { paths: 0, points: 0 }
  },

  /* Depth panel state (D-18). `raw` is the model's affine-invariant inverse
     depth (Float32Array, bigger = nearer); every display and export is
     developed from it on the fly (develop/develop.js), so the develop
     controls never re-infer. Fully isolated from the etch pipeline. */
  depth: {
    raw: null,
    w: 0,
    h: 0,
    rawLo: 0,            // percentile range of the last run, cached per raw
    rawHi: 1,
    device: '',          // 'webgpu' | 'wasm' once probed
    dtype: 'auto',       // auto | fp16 | q4f16 | uint8
    status: 'idle',      // idle | loading | running | ready | error
    statusText: 'Run depth to estimate a map from the source image.',
    ms: 0,
    autoRun: true,
    develop: { smooth: 0, black: 0, white: 100, gamma: 1.0, contrast: 0, invert: false },
    cmap: 'grayscale',
    preset: 'neutral'
  },

  /* Ultra detail chain (D-34): the developed DA V2 depth map as macro base
     form, with the etch passes burning micro detail on top (mask edge bands →
     ridges, quantized grey → halftone stipple), combined on a hires grid
     (proc × hires) into `field` (Float32 heights 0..1). Armed by the
     "Depth-layered ultra" checkbox in the Laser Dither & Halftone card; while
     armed the 3D `ultra` source, the plate auto-steps and the 16-bit height
     export all follow the field. */
  ultra: {
    on: false,
    hires: 2,            // 1 | 2 | 3 — grid multiplier over proc resolution
    depthWeight: 0.65,   // macro base contribution
    detail: 0.55,        // micro detail contribution
    edgeGain: 0.8,       // ridge strength on pass-mask boundaries
    microScale: 1.0,     // stipple cell multiplier (lower = finer dots)
    w: 0,
    h: 0,
    field: null          // Float32Array heights 0..1 at w×h
  },

  /* 3D relief + knife preview state (D-20). Scene units are millimetres. */
  three3d: {
    view: 'relief',       // 'relief' (plate + reference knife) | 'knife' (blade preview)
    mode: 'sim',           // design source: 'sim' (hand-etched, D-24 default) | 'layers' | 'depth'
    knife: 'gyuto',        // gyuto | nakiri | paring
    plateMm: 300,          // physical plate width the source image maps onto
    depthMm: 2,            // peak-to-peak relief depth in mm (true acid etch is 0.3–0.8)
    showKnife: false,      // reference knife hidden for now (D-26); UI removed
    wireframe: false,      // wireframe overlay on the relief (wireframe-sheet homage)
    invert: false          // flip relief direction (etched sinks ↔ rises)
  },

  /* Hand-etch simulator (D-23, D-24). Pixel fields at proc resolution:
     base = printed composite RGB (null = white resist plate),
     etch = accumulated burn depth (Float32, 0..1.6, repeats deepen),
     scratched = exposed-metal mask (Uint8),
     paint = freehand paint RGB + paintMask (Uint8) for the paint brush. */
  sim: {
    tool: 'burn',   // 'burn' | 'scratch' | 'paint'
    volts: 12,
    amps: 4,
    stencil: 0,
    brushSize: 26,
    paintColor: '#ff2d55',
    splitPct: 50,   // horizontal split between the stencil pane and the etch pane (D-40)
    hatchVisible: true,   // D-39: show/hide the hatch preview card
    w: 0,
    h: 0,
    base: null,
    etch: null,
    scratched: null,
    paint: null,
    paintMask: null,
    /* Edit history timeline (D-31): entries {label, time, snap} + current index */
    history: [],
    historyPos: -1
  }
};