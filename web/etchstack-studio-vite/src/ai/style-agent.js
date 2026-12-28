/**
 * AI style agent orchestration (D-38) — the *AI Style Agent* card's brain:
 *
 *   designPrompts()  sends the loaded image + depth map (vision messages)
 *                    with the (editable) system prompt to the chat model,
 *                    parses the strict JSON contract and renders the
 *                    description + editable prompt lists.
 *   generateStyle()  feeds each designed prompt to the image model
 *                    (edits endpoint with the source as reference when
 *                    enabled, generations fallback) and appends results.
 *
 * DOM painting lives here; wiring lives in events/ai-controls.js.
 */
import { state } from '../state/state.js';
import { $ } from '../utils/dom.js';
import { showToast } from '../ui/toast.js';
import { getAiSettings } from './settings.js';
import { chatComplete, generateImage } from './client.js';

/** Last design result: {description, lineArt[], shadedArt[]}. */
let lastDesign = null;
let busy = false;

/* ---------- helpers ---------- */

function setBusy(on, label) {
  busy = on;
  const badge = $('aiStatusBadge');
  if (badge) badge.textContent = on ? (label || 'working…') : (lastDesign ? 'ready' : 'idle');
  ['aiDesignBtn', 'aiGenLineBtn', 'aiGenShadeBtn', 'aiGenAllBtn'].forEach(id => {
    const b = $(id); if (b) b.disabled = on;
  });
}

/** Downscale a canvas to a JPEG data URL (max side 1024) for the API. */
function canvasToDataUrl(cv, max = 1024) {
  const scale = Math.min(1, max / Math.max(cv.width, cv.height));
  const w = Math.max(1, Math.round(cv.width * scale));
  const h = Math.max(1, Math.round(cv.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w; tmp.height = h;
  tmp.getContext('2d').drawImage(cv, 0, 0, w, h);
  return tmp.toDataURL('image/jpeg', 0.85);
}

/** Reference images for the agent: source composite + depth map (when run). */
function collectReferences() {
  const refs = [];
  const main = $('mainCanvas');
  if (main && main.width > 1) refs.push({ label: 'source', dataUrl: canvasToDataUrl(main) });
  const depth = $('depthCanvas');
  if (depth && state.depth.raw && state.depth.w > 1) {
    refs.push({ label: 'depth', dataUrl: canvasToDataUrl(depth) });
  }
  return refs;
}

/** The source photo as the generation reference (edits endpoint). */
function sourceReference() {
  const main = $('mainCanvas');
  return main && main.width > 1 ? canvasToDataUrl(main) : null;
}

/** Tolerant JSON-contract parse: strip fences, take the outermost object. */
function parseAgentJson(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  const j = JSON.parse(t);
  const arr = v => Array.isArray(v) ? v.map(String).filter(s => s.trim()) : [];
  return {
    description: typeof j.description === 'string' ? j.description : '',
    lineArt: arr(j.lineArt),
    shadedArt: arr(j.shadedArt)
  };
}

/* ---------- rendering ---------- */

function promptRow(style, prompt, i) {
  const row = document.createElement('div');
  row.className = 'ai-prompt-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'ai-prompt-input';
  input.value = prompt;
  input.dataset.style = style;
  input.dataset.i = String(i);
  row.appendChild(input);
  return row;
}

function renderDesign(d) {
  lastDesign = d;
  $('aiResult').hidden = false;
  $('aiDescription').textContent = d.description || '(no description returned)';
  const lineBox = $('aiLinePrompts');
  const shadeBox = $('aiShadePrompts');
  lineBox.innerHTML = '';
  shadeBox.innerHTML = '';
  if (!d.lineArt.length && !d.shadedArt.length) {
    lineBox.innerHTML = '<div class="note">The agent returned no prompts — check the system prompt in AI settings, then design again.</div>';
    return;
  }
  d.lineArt.forEach((p, i) => lineBox.appendChild(promptRow('lineArt', p, i)));
  d.shadedArt.forEach((p, i) => shadeBox.appendChild(promptRow('shadedArt', p, i)));
  // edits made in the inputs win over the stored design
  lineBox.oninput = shadeBox.oninput = e => {
    const { style, i } = e.target.dataset;
    if (lastDesign && lastDesign[style]) lastDesign[style][Number(i)] = e.target.value;
  };
}

function appendResult(url, style, i) {
  const grid = $('aiResults');
  const cell = document.createElement('div');
  cell.className = 'ai-result-cell';
  const img = document.createElement('img');
  img.src = url;
  img.alt = `${style} ${i + 1}`;
  img.loading = 'lazy';
  const dl = document.createElement('a');
  dl.className = 'ai-dl';
  dl.textContent = '↓ download';
  dl.download = `${style}_${i + 1}.png`;
  if (/^https?:/.test(url)) {
    // cross-origin: fetch → blob so the download button actually saves
    dl.addEventListener('click', async e => {
      e.preventDefault();
      try {
        const blob = await (await fetch(url)).blob();
        const u = URL.createObjectURL(blob);
        dl.href = u;
        dl.click();
        setTimeout(() => URL.revokeObjectURL(u), 4000);
      } catch { window.open(url, '_blank'); }
    });
  } else {
    dl.href = url;
  }
  cell.appendChild(img);
  cell.appendChild(dl);
  grid.appendChild(cell);
}

/* ---------- actions ---------- */

export async function designPrompts() {
  if (busy) return;
  const refs = collectReferences();
  if (!refs.length) { showToast('Load an image first.'); return; }
  const s = getAiSettings();
  const n = Math.max(1, Number(s.promptsPerStyle) || 2);
  const content = [];
  for (const r of refs) {
    content.push({
      type: 'text',
      text: r.label === 'depth'
        ? 'Attached second image: the AI depth map of the source (white = near/raised, black = far/recessed).'
        : 'Attached first image: the source photo to re-render.'
    });
    content.push({ type: 'image_url', image_url: { url: r.dataUrl } });
  }
  content.push({
    type: 'text',
    text: `Design exactly ${n} LINE ART prompts and exactly ${n} SHADED ART prompts. Explain the image first in "description". Reply with the JSON contract only.`
  });
  setBusy(true, 'agent thinking…');
  try {
    const text = await chatComplete([
      { role: 'system', content: s.systemPrompt },
      { role: 'user', content }
    ]);
    let d;
    try {
      d = parseAgentJson(text);
    } catch {
      // non-JSON answer — keep the text as the description so nothing is lost
      d = { description: String(text).slice(0, 1200), lineArt: [], shadedArt: [] };
      showToast('Agent reply was not the JSON contract — showing it as text. Tweak the system prompt in ⚙ settings.');
    }
    renderDesign(d);
    setBusy(false);
  } catch (e) {
    setBusy(false);
    const badge = $('aiStatusBadge');
    if (badge) badge.textContent = 'error';
    showToast(`AI agent failed: ${e.message}`);
  }
}

export async function generateStyle(style) {
  if (busy) return;
  if (!lastDesign) { showToast('Design prompts first.'); return; }
  const prompts = (lastDesign[style] || []).map(p => p.trim()).filter(Boolean);
  if (!prompts.length) { showToast(`No ${style} prompts to generate.`); return; }
  const s = getAiSettings();
  const ref = s.useRef ? sourceReference() : null;
  setBusy(true, `generating ${prompts.length}…`);
  let ok = 0;
  for (let i = 0; i < prompts.length; i++) {
    try {
      const urls = await generateImage(prompts[i], ref);
      if (urls.length) { appendResult(urls[0], style, i); ok++; }
    } catch (e) {
      showToast(`${style} #${i + 1} failed: ${e.message}`);
    }
  }
  setBusy(false);
  if (ok) showToast(`Generated ${ok}/${prompts.length} ${style} image${ok === 1 ? '' : 's'}.`);
}

export async function generateAll() {
  await generateStyle('lineArt');
  await generateStyle('shadedArt');
}

export function clearAiResults() {
  $('aiResults').innerHTML = '';
}