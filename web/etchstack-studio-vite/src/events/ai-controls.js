/**
 * AI Style Agent wiring (D-38) — card buttons + the settings popup.
 * Settings apply live on input (persisted to localStorage); the system
 * prompt textarea is the fine-tuning surface, with a reset-to-default button
 * and a connection test. Escape / backdrop close the popup.
 */
import { $ } from '../utils/dom.js';
import { showToast } from '../ui/toast.js';
import { getAiSettings, saveAiSettings, resetSystemPrompt, DEFAULT_SYSTEM_PROMPT } from '../ai/settings.js';
import { designPrompts, generateStyle, generateAll } from '../ai/style-agent.js';
import { testConnection } from '../ai/client.js';

function openSettings() {
  const s = getAiSettings();
  $('aiSetBaseUrl').value = s.baseUrl;
  $('aiSetApiKey').value = s.apiKey;
  $('aiSetChatModel').value = s.chatModel;
  $('aiSetImageModel').value = s.imageModel;
  $('aiSetPrompts').value = s.promptsPerStyle;
  $('aiSetImageSize').value = s.imageSize;
  $('aiSetUseRef').checked = !!s.useRef;
  $('aiSetSystemPrompt').value = s.systemPrompt;
  $('aiTestStatus').textContent = '';
  $('aiSettingsModal').hidden = false;
}

function closeSettings() {
  $('aiSettingsModal').hidden = true;
}

export function initAiControls() {
  // ---- card actions ----
  $('aiDesignBtn').addEventListener('click', designPrompts);
  $('aiGenLineBtn').addEventListener('click', () => generateStyle('lineArt'));
  $('aiGenShadeBtn').addEventListener('click', () => generateStyle('shadedArt'));
  $('aiGenAllBtn').addEventListener('click', generateAll);
  $('aiSettingsBtn').addEventListener('click', openSettings);

  // ---- settings popup: live-apply every field ----
  const bindText = (id, key) => {
    $(id).addEventListener('input', e => saveAiSettings({ [key]: e.target.value }));
  };
  bindText('aiSetBaseUrl', 'baseUrl');
  bindText('aiSetApiKey', 'apiKey');
  bindText('aiSetChatModel', 'chatModel');
  bindText('aiSetImageModel', 'imageModel');
  bindText('aiSetImageSize', 'imageSize');
  $('aiSetPrompts').addEventListener('input', e => {
    saveAiSettings({ promptsPerStyle: Math.max(1, Math.min(6, Number(e.target.value) || 2)) });
  });
  $('aiSetUseRef').addEventListener('change', e => saveAiSettings({ useRef: e.target.checked }));

  // system prompt fine-tuning
  $('aiSetSystemPrompt').addEventListener('input', e => saveAiSettings({ systemPrompt: e.target.value }));
  $('aiResetPromptBtn').addEventListener('click', () => {
    resetSystemPrompt();
    $('aiSetSystemPrompt').value = DEFAULT_SYSTEM_PROMPT;
    showToast('System prompt reset to default.');
  });

  // connection test
  $('aiTestBtn').addEventListener('click', async () => {
    const st = $('aiTestStatus');
    st.textContent = 'testing…';
    try {
      st.textContent = await testConnection();
      st.style.color = 'var(--ok)';
    } catch (e) {
      st.textContent = `failed: ${e.message}`;
      st.style.color = 'var(--danger)';
    }
  });

  // close: ✕, backdrop click, Escape
  $('aiSettingsClose').addEventListener('click', closeSettings);
  $('aiSettingsModal').addEventListener('click', e => {
    if (e.target === $('aiSettingsModal')) closeSettings();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('aiSettingsModal').hidden) closeSettings();
  });
}