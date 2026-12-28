/**
 * OpenAI-compatible client for the AI style agent (D-38) — chat completions
 * (vision messages) + image generation. Two endpoints for images:
 *
 *   /images/edits     preferred when a reference image is on — qwen-image-2.1
 *                     re-renders the actual source photo;
 *   /images/generations  text-only fallback (also what edits-less servers serve).
 *
 * The edits call falls back to generations automatically when the server
 * answers 404/405/501 (endpoint not implemented); any other error surfaces.
 * Responses are normalised: b64_json → data: URL, url → url.
 */
import { getAiSettings } from './settings.js';

const trimBase = (b) => b.replace(/\/+$/, '');

async function postJson(path, body) {
  const s = getAiSettings();
  const res = await fetch(`${trimBase(s.baseUrl)}/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${s.apiKey}`
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = (j.error && (j.error.message || j.error)) || JSON.stringify(j).slice(0, 200);
    } catch { /* non-JSON error body */ }
    const err = new Error(`HTTP ${res.status}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Chat completion → assistant text (handles string or parts-array content). */
export async function chatComplete(messages, opts = {}) {
  const s = getAiSettings();
  const j = await postJson('chat/completions', {
    model: s.chatModel,
    messages,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 1400
  });
  const c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(p => (typeof p === 'string' ? p : p.text || '')).join('');
  throw new Error('chat response had no content');
}

/** Normalise an images response → array of {url} (data: URLs or http URLs). */
function extractImages(j) {
  const arr = (j && (j.data || j.images)) || [];
  return arr.map(it => {
    if (it.b64_json) return `data:image/png;base64,${it.b64_json}`;
    if (it.url) return it.url;
    return null;
  }).filter(Boolean);
}

/** One image for `prompt`; reference image via edits when enabled + supported. */
export async function generateImage(prompt, refDataUrl) {
  const s = getAiSettings();
  const size = s.imageSize.trim();
  if (s.useRef && refDataUrl) {
    try {
      const blob = await (await fetch(refDataUrl)).blob();
      const fd = new FormData();
      fd.append('model', s.imageModel);
      fd.append('prompt', prompt);
      fd.append('image', blob, 'reference.png');
      fd.append('n', '1');
      if (size) fd.append('size', size);
      const res = await fetch(`${trimBase(s.baseUrl)}/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s.apiKey}` },
        body: fd
      });
      if (res.ok) return extractImages(await res.json());
      const status = res.status;
      let detail = '';
      try { detail = JSON.stringify(await res.json()).slice(0, 160); } catch { /* ignore */ }
      // endpoint missing → fall through to generations; anything else is real
      if (status !== 404 && status !== 405 && status !== 501) {
        throw new Error(`edits HTTP ${status}${detail ? ` — ${detail}` : ''}`);
      }
    } catch (e) {
      if (e instanceof TypeError) { /* network/CORS on the edits call — fall back */ }
      else if (/edits HTTP/.test(e.message)) throw e;
      else throw e;
    }
  }
  const body = { model: s.imageModel, prompt, n: 1 };
  if (size) body.size = size;
  return extractImages(await postJson('images/generations', body));
}

/** GET /models with the configured key — the settings popup's test button. */
export async function testConnection() {
  const s = getAiSettings();
  const res = await fetch(`${trimBase(s.baseUrl)}/models`, {
    headers: { Authorization: `Bearer ${s.apiKey}` }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  const n = Array.isArray(j.data) ? j.data.length : 0;
  return n ? `${n} model${n === 1 ? '' : 's'} visible` : 'connected';
}