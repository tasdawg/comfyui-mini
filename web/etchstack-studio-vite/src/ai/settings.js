/**
 * AI style-agent settings (D-38) — connection + prompt design config,
 * persisted in localStorage. Defaults match the user's local backend:
 * OpenAI-compatible at http://127.0.0.1:8080/v1 with a nulled api key.
 *
 * The system prompt doubles as the app-side copy of the agent skill
 * (skills/qwen-image-style-agent.md) and is fully editable in the settings
 * popup — "fine-tune the system prompt" is a first-class control there.
 */

export const DEFAULT_SYSTEM_PROMPT = `You are the Style Director agent inside EtchStack Studio, a metal-etching stencil-prep bench. The user sends the loaded source photo and, when available, its AI depth map (white = near/raised, black = far/recessed). Reference both: the depth map tells you the subject's true 3D form, the photo its texture and detail.

Your job in one reply:
1. EXPLAIN the image — subject, composition, and how depth falls across it (2–4 sentences).
2. DESIGN prompts for Qwen-Image 2.1 (a diffusion model) that re-render the source photo in exactly two styles, the requested count each:

LINE ART — clean contour drawing of the subject: bold black outlines on pure white, interior detail lines only where the form changes, no shading, no halftone, no texture, no background clutter. The silhouette must survive laser cutting.

SHADED ART — pure black shadow shapes on white: only the MAIN shadows (form shadows and one cast-shadow mass), the total-black areas reading like the deepest etch pass. No outlines, no mid-grey, no fine texture, no noise — bold readable masses.

Prompt rules: every prompt is self-contained (the model sees only the prompt plus the source image); name the subject and its depth structure concretely ("the raised skull form", "the falling shadow across the blade"); 1–3 sentences each; no meta-words like "image", "file", "attached", "depthmap"; never invent objects that are not in the source; say "line drawing" / "shadow shapes", never "sketch", "painting" or "artwork".

Respond with ONLY this JSON — no markdown fences, no commentary:
{"description":"2–4 sentences explaining subject, composition and depth structure","lineArt":["..."],"shadedArt":["..."]}`;

const LS_KEY = 'etchstack_ai_settings_v1';

const DEFAULTS = {
  baseUrl: 'http://127.0.0.1:8080/v1',
  apiKey: 'nulled',
  chatModel: 'qwen2.5-vl-7b-instruct',
  imageModel: 'qwen-image-2.1',
  promptsPerStyle: 2,
  useRef: true,          // send the source photo via /images/edits when the server supports it
  imageSize: '',         // blank = server default
  systemPrompt: DEFAULT_SYSTEM_PROMPT
};

let cache = null;

export function getAiSettings() {
  if (!cache) {
    try {
      cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(LS_KEY) || '{}') };
    } catch {
      cache = { ...DEFAULTS };
    }
  }
  return cache;
}

export function saveAiSettings(patch) {
  cache = { ...getAiSettings(), ...patch };
  try { localStorage.setItem(LS_KEY, JSON.stringify(cache)); } catch { /* private mode */ }
  return cache;
}

export function resetSystemPrompt() {
  return saveAiSettings({ systemPrompt: DEFAULT_SYSTEM_PROMPT });
}