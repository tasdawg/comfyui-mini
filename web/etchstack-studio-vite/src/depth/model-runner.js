/**
 * Depth Anything V2 Small runner (D-18, D-21) — the depth panel's only gateway to
 * transformers.js. Lazy-imports the runtime so the initial bundle stays lean,
 * caches one pipeline per (source, device, dtype), probes WebGPU for real
 * (navigator.gpu AND a resolvable adapter) and falls back WebGPU→WASM with a
 * wasm-safe precision when the GPU session blows up — no browser flags and no
 * manual precision pick required. Resolves weights local-first
 * (`public/models/da-v2-small`, gitignored) with the HuggingFace CDN as
 * fallback, and guards stale runs with a seq counter (same pattern as
 * trace/build-svg.js).
 */
import { state } from '../state/state.js';
import { percentileRange } from './develop.js';
import { localWeightsPresent } from './weights.js';

const LOCAL_BASE = `${import.meta.env.BASE_URL}models/da-v2-small`;
const REMOTE_ID = 'onnx-community/depth-anything-v2-small';

let pipeP = null;   // promise for the current cacheKey
let cacheKey = '';
let seq = 0;

/**
 * Async WebGPU probe — `navigator.gpu` existing is not enough: Chrome exposes
 * it (on secure origins) even when the GPU is blocklisted/absent and
 * `requestAdapter()` then fails, which used to surface as a hard
 * "Failed to get GPU adapter" error. Cached for the session; a null/throwing
 * adapter stays null (a running tab can't gain a GPU without a reload).
 */
let gpuP = null;
export function webgpuUsable() {
  if (!gpuP) {
    gpuP = (async () => {
      if (typeof navigator === 'undefined' || !navigator.gpu) return false;
      try { return Boolean(await navigator.gpu.requestAdapter()); }
      catch (_) { return false; }
    })();
  }
  return gpuP;
}

/**
 * Precision the current device can actually run: "auto" resolves per device,
 * and webgpu-only precisions (fp16/q4f16) map to the wasm-safe uint8 when
 * there is no working GPU, so the weights probe and the run always agree.
 */
export async function effectiveDtype() {
  const gpu = await webgpuUsable();
  const d = state.depth.dtype;
  if (d === 'auto') return gpu ? 'q4f16' : 'uint8';
  if (!gpu && (d === 'fp16' || d === 'q4f16')) return 'uint8';
  return d;
}

async function getPipeline(onProgress) {
  const gpu = await webgpuUsable();
  const dtype = await effectiveDtype();
  // Primary candidate on the best device; when WebGPU is nominally present but
  // the adapter/session blows up anyway, retry on wasm with the safe precision.
  const candidates = gpu
    ? [{ device: 'webgpu', dtype }, { device: 'wasm', dtype: 'uint8' }]
    : [{ device: 'wasm', dtype }];
  const key = candidates.map(c => `${c.device}:${c.dtype}`).join('>');
  if (key !== cacheKey) { cacheKey = key; pipeP = null; }
  if (!pipeP) {
    const p = (async () => {
      const tf = await import('@huggingface/transformers');
      let lastErr;
      for (const c of candidates) {
        const local = await localWeightsPresent(c.dtype);
        try {
          // v4 flipped allowLocalModels to false by default. Re-open it ONLY when we
          // actually pass the local folder as the model id: with it on, transformers
          // also probes env.localModelPath ('/models/<id>/…') for hub ids, and the
          // Vite SPA fallback answers those probes with index.html → JSON parse blow-up.
          tf.env.allowLocalModels = local;
          const pipe = await tf.pipeline('depth-estimation', local ? LOCAL_BASE : REMOTE_ID, {
            device: c.device, dtype: c.dtype, progress_callback: onProgress,
          });
          return { pipe, device: c.device, dtype: c.dtype, from: local ? 'local weights' : 'HF CDN' };
        } catch (err) {
          lastErr = err;
          if (c.device !== 'webgpu') throw err; // wasm failing is terminal
        }
      }
      throw lastErr;
    })();
    // self-heal: a failed pipeline build must not stick around and block retries
    p.catch(() => { if (pipeP === p) pipeP = null; });
    pipeP = p;
  }
  return pipeP;
}

/**
 * Estimate depth for the current source image. Resolves `{device, dtype,
 * from, ms}` on success, or `null` when a newer run superseded this one.
 * Throws on encode/shape failures so the caller can show an error state.
 */
export async function runDepth(onProgress) {
  const src = state.srcCanvas;
  if (!src || !src.width) throw new Error('No source image loaded.');
  const mySeq = ++seq;
  state.depth.status = 'loading';
  const { pipe, device, dtype, from } = await getPipeline(onProgress);
  if (mySeq !== seq) return null;
  state.depth.status = 'running';
  const t0 = performance.now();
  const blob = await new Promise((res, rej) =>
    src.toBlob(b => b ? res(b) : rej(new Error('Canvas could not be encoded.')), 'image/png'));
  const url = URL.createObjectURL(blob);
  let out;
  try { out = await pipe(url); } finally { URL.revokeObjectURL(url); }
  if (mySeq !== seq) return null;
  // The pipeline interpolates back to the input image size and hands over a
  // 2-D [H, W] float tensor (bigger = nearer, affine-invariant).
  const pd = out.predicted_depth;
  const dims = pd && pd.dims ? pd.dims : null;
  if (!dims || dims.length < 2) throw new Error('Unexpected model output shape.');
  const h = dims[dims.length - 2];
  const w = dims[dims.length - 1];
  const data = pd.data;
  const raw = data instanceof Float32Array ? data : new Float32Array(data);
  if (raw.length !== h * w) throw new Error(`Depth tensor size mismatch (${raw.length} vs ${h * w}).`);
  state.depth.raw = raw;
  state.depth.w = w;
  state.depth.h = h;
  const [lo, hi] = percentileRange(raw);
  state.depth.rawLo = lo;
  state.depth.rawHi = hi;
  state.depth.device = device;
  state.depth.ms = Math.round(performance.now() - t0);
  state.depth.status = 'ready';
  return { device, dtype, from, ms: state.depth.ms };
}

/** Invalidate any in-flight run (used when the source image changes). */
export function cancelDepth() { seq++; }

/**
 * Build (or reuse) the pipeline without running inference — the weights
 * Download button uses this to warm the browser cache when local files are
 * absent. Resolves the same info object as a run, minus timing.
 */
export async function warmPipeline(onProgress) {
  const { device, dtype, from } = await getPipeline(onProgress);
  state.depth.device = device;
  return { device, dtype, from };
}
