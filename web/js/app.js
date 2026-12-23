import { openImageSheet, openBatchPicker } from './image-picker.js';

// --- APP STATE ---
const els = {
    controls: document.getElementById('controls-container'),
    hiddenList: document.getElementById('hidden-list'),
    hiddenContainer: document.getElementById('hidden-container'),
    genBtn: document.getElementById('generate-btn'),
    stopBtn: document.getElementById('interrupt-btn'),
    editBtn: document.getElementById('edit-btn'),
    saveLayoutBtn: document.getElementById('save-layout-btn'),
    result: document.getElementById('result-image'),
    preview: document.getElementById('preview-image'),
    loading: document.getElementById('loading-overlay'),
    progress: document.getElementById('progress-text'),
    dot: document.getElementById('status-dot'),
    empty: document.getElementById('empty-state'),
    header: document.getElementById('header-title'),
    modal: document.getElementById('image-modal'),
    modalImg: document.getElementById('modal-image'),
    closeModal: document.getElementById('close-modal'),
    termToggle: document.getElementById('terminal-toggle'),
    wsStatusDot: document.getElementById('ws-status-dot'),
    termLog: document.getElementById('terminal-log'),
    termClearBtn: document.getElementById('term-clear-btn'),
    compareBtn: document.getElementById('compare-btn'),
    referenceBtn: document.getElementById('reference-btn'),
    compareModal: document.getElementById('compare-modal'),
    compareNew: document.getElementById('compare-new'),
    compareOld: document.getElementById('compare-old'),
    compareSlider: document.getElementById('compare-slider'),
    compareDivider: document.getElementById('compare-divider'),
    compareHandle: document.getElementById('compare-handle'),
    compareClose: document.getElementById('compare-close'),
    minimap: document.getElementById('preview-minimap'),
    minimapImg: document.getElementById('minimap-img'),
    mainScroll: document.getElementById('main-scroll')
};

let loadedWorkflow = {};
let baselineWorkflow = {};   // Snapshot at load time; run() diffs against this
let previewUrl = null;       // Object URL of the latest live sampling preview
let loadedLayout = [];
let objectInfo = {};
let fooocusStyles = [];
let clientId = ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
let socket = null;
let currentPromptId = null;

// --- batch / peek / looks-presets / notifications state ---
// Batch reel: run the loaded workflow once per picked image via plain /prompt
// (no library mutation, no diff persist), collecting results in a strip.
let batchState = null;          // {active, cancel, passes:[{label,prompt}], idx, results, title}
// runOutputs[nodeId] = [{filename, subfolder, type, peek}] — last-run + peek thumbs
let runOutputs = {};
let peekPrompts = {};           // nodeId -> prompt_id of a running peek (one at a time)
let completionWaiters = [];     // [{pid, resolve, timer}] resolved when the queue drains
let presets = {};               // look name -> {nodeId|class_type: {inputKey: value}}
let presetsFile = '';           // library filename the looks belong to
let notifyEnabled = false;      // "ping me when a run finishes"
const PEEK_ID = '900001';       // throwaway PreviewImage node id for peeks
let previewCard = null;   // the main preview card at the top of #main-scroll
let lastResultImage = null; // {filename, subfolder, type} of the most recent generated image
let referenceNodeId = null; // id of the LoadImage node currently acting as a generated-image reference
let modalMeta = null;      // {filename, subfolder, type} of the image in the fullscreen modal (provenance)
let hadActiveRun = false;  // something we started is in flight — gates the done-haptic
let etaState = null;       // {lastValue, lastTime, ema} — sampling-step timing for the ETA readout

// --- Terminal Console State ---
const terminalMaxLines = 300;
let terminalCollapsed = true;

// --- NEW STATE FOR GROUPS ---
let isEditMode = false;
let isGroupingMode = false;     // True when we are currently selecting inputs
let showGroupsOnly = false;     // True when "Groups Only" filter is active
let customGroups = [];          // Array of { id, title, inputs: [{nodeId, key}] }
let activeGroupId = null;       // ID of the group currently being built
let thumbBoundInputs = new Set();  // Tracks input elements that already have thumbnail handlers bound (avoids duplicate bindings across renders)

// --- FAVORITES HELPERS (server-side) ---
// Memoized: renderControls calls this once per image node, and they all run in
// the same pass — one shared fetch instead of N serial round-trips.
let favoritesCache = null;
let favoritesPromise = null;
function getFavorites() {
    if (favoritesCache) return Promise.resolve(favoritesCache);
    if (!favoritesPromise) {
        favoritesPromise = (async () => {
            try {
                const res = await fetch('/mini/load_favorites');
                favoritesCache = res.ok ? await res.json() : [];
            } catch { favoritesCache = []; }
            return favoritesCache;
        })();
    }
    return favoritesPromise;
}

async function setFavorites(list) {
    try {
        await fetch('/mini/save_favorites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ list }) });
        favoritesCache = list; // invalidate the shared cache with the new value
    } catch (e) { console.error('[app] Save favorites failed:', e.message); }
}

async function populateImageSelect(selectEl, allOptions, currentFilename) {
    const favorites = await getFavorites();
    console.log(`[populateImageSelect] Favorites (${favorites.length}):`, favorites);
    console.log(`[populateImageSelect] All options (${allOptions.length}):`, allOptions.slice(0, 5));

    // Section header: ** Favorites **
    const favHeader = document.createElement('option');
    favHeader.disabled = true;
    favHeader.textContent = '** Favorites **' + (favorites.length > 0 ? ` (${favorites.length})` : ' (none)');
    favHeader.className = 'text-[8px] font-bold text-zinc-500 uppercase tracking-wider px-1 py-0.5 bg-zinc-900/40';
    selectEl.appendChild(favHeader);

    const allBaseNames = new Set(allOptions.map(o => o.replace(/\.[^/.]+$/, '')));

    for (const fav of favorites) {
        const favBaseName = fav.replace(/\.[^/.]+$/, '');
        // Try exact match first, then base-name cross-folder match
        let matchedOpt = allOptions.find(o => o === fav || o.replace(/\.[^/.]+$/, '') === favBaseName);
        if (matchedOpt !== undefined) {
            console.log(`[populateImageSelect] Matched favorite "${fav}" -> "${matchedOpt}"`);
            const oEl = document.createElement('option');
            oEl.value = matchedOpt;
            oEl.innerText = favBaseName;
            if (matchedOpt === currentFilename) oEl.selected = true;
            selectEl.appendChild(oEl);
        } else {
            // Output image not in input folder — inject a hidden option that bridges via /mini/bridge_image
            console.log(`[populateImageSelect] Favorite "${fav}" bridged from output to input`);
            const oEl = document.createElement('option');
            oEl.value = fav;
            oEl.innerText = '** ' + favBaseName + ' (favorites) **';
            oEl.style.fontStyle = 'italic';
            oEl.style.color = '#fbbf24';
            selectEl.appendChild(oEl);
        }
    }

    // Divider option: --- All Images ---
    const divOpt = document.createElement('option');
    divOpt.disabled = true;
    divOpt.textContent = '--- All Images ---';
    divOpt.className = 'text-[8px] font-bold text-zinc-600 uppercase tracking-wider px-1 py-0.5 bg-zinc-900/20';
    selectEl.appendChild(divOpt);

    for (const opt of allOptions) {
        if (favorites.includes(opt)) continue;  // already shown in favorites section
        const oEl = document.createElement('option');
        oEl.value = opt;
        oEl.innerText = opt.replace(/\.[^/.]+$/, '');
        if (opt === currentFilename) oEl.selected = true;
        selectEl.appendChild(oEl);
    }

    // If the current file is not in the (possibly stale) list — just uploaded,
    // pasted or picked via the image sheet — add it so the select shows it
    // selected instead of snapping back to the first option.
    if (currentFilename && !allOptions.includes(currentFilename) && !favorites.includes(currentFilename)) {
        const oEl = document.createElement('option');
        oEl.value = currentFilename;
        oEl.innerText = currentFilename.replace(/\.[^/.]+$/, '') + ' (current)';
        oEl.selected = true;
        selectEl.appendChild(oEl);
    }
}

    // --- TERMINAL CONSOLE ---
function termTs() { const d = new Date(); return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`; }

const TERM_COLORS = { info: 'text-blue-400', success: 'text-emerald-400', warn: 'text-yellow-400', error: 'text-red-400', progress: 'text-zinc-500' };
function logTerminal(msg, level) {
    if (!level) return;
    if (!els.termLog) {
        // The terminal console was removed from the run page — keep diagnostics
        // visible in the browser console instead of dropping them silently.
        try { console.log(`[mini:${level}] ${msg}`); } catch (e) {}
        return;
    }
    const line = document.createElement('div');
    line.className = `term-line ${TERM_COLORS[level] || TERM_COLORS.info}`;
    line.textContent = `[${termTs()}] ${msg}`;
    els.termLog.appendChild(line);
    while (els.termLog.children.length > terminalMaxLines) els.termLog.removeChild(els.termLog.firstChild);
    els.termLog.scrollTop = els.termLog.scrollHeight;
}

// --- IMAGE THUMBNAIL RENDERER ---
function renderImageThumbnail(nodeId, filename) {
    if (!filename || !els.result) return null;

    const container = document.createElement('div');
    container.className = "image-thumb-container flex items-center gap-2";

    const img = document.createElement('img');
    img.src = `/view?filename=${encodeURIComponent(filename)}&type=input&t=${Date.now()}`;
    img.alt = filename;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.style.cssText = `width:48px;height:48px;object-fit:cover;border-radius:6px;border:1.5px solid #3f3f46;cursor:pointer;background:#09090b;display:block;flex-shrink:0;`;

    img.onerror = () => {
        container.style.display = 'none';
        showImageNotFoundIndicator(nodeId, filename);
    };

    img.onload = () => {
        if (container.classList.contains('image-thumb-container')) {
            console.log(`[Thumb] Loaded: ${filename}`);
        }
        hideImageNotFoundIndicator(nodeId);
    };

    img.onclick = (e) => {
        e.stopPropagation();
        openModal(`/view?filename=${encodeURIComponent(filename)}&type=input&t=${Date.now()}`);
    };

    container.appendChild(img);
    return container;
}

function showImageNotFoundIndicator(nodeId, filename) {
    const card = document.querySelector(`.compact-card[data-id="${nodeId}"]`);
    if (!card) return;
    
    let indicator = card.querySelector('.image-not-found-indicator');
    if (indicator) return;

    const inputEl = card.querySelector('input[data-key="image"], select[data-key="image"]');
    if (!inputEl) return;

    inputEl.classList.add('border-red-500', 'ring-1', 'ring-red-500/50');

    indicator = document.createElement('div');
    indicator.className = "image-not-found-indicator absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-[1px] rounded text-[8px] font-bold text-red-300 uppercase tracking-widest pointer-events-none";
    indicator.textContent = "Image Not Found";

    const wrapper = inputEl.closest('div') || inputEl.parentElement;
    if (wrapper && !wrapper.classList.contains('relative')) {
        wrapper.style.position = 'relative';
    }
    if (wrapper) {
        wrapper.appendChild(indicator);
    } else {
        card.appendChild(indicator);
    }

    console.log(`[Thumb] Not found: ${filename}`);
}

function hideImageNotFoundIndicator(nodeId) {
    const card = document.querySelector(`.compact-card[data-id="${nodeId}"]`);
    if (!card) return;

    const indicator = card.querySelector('.image-not-found-indicator');
    if (indicator) indicator.remove();

    const inputEl = card.querySelector('input[data-key="image"], select[data-key="image"]');
    if (inputEl) {
        inputEl.classList.remove('border-red-500', 'ring-1', 'ring-red-500/50');
    }
}

function updateNodeThumbnail(card, nodeId, filename) {
    const existing = card.querySelector('.image-thumb-container');
    if (existing) existing.remove();

    if (!filename || !els.result) return;
    if (card.dataset.classType === "LoadImage" || card.dataset.classType === "LoadImageMask") {
        hideImageNotFoundIndicator(nodeId);
        const thumbContainer = renderImageThumbnail(nodeId, filename);
        if (thumbContainer) {
            const thumbCell = document.createElement('div');
            thumbCell.className = 'px-3 py-2 border-t border-[#27272a] bg-white/[0.02] flex items-center justify-end';
            thumbCell.appendChild(thumbContainer);
            card.insertBefore(thumbCell, card.firstChild.nextSibling);
        }
    }
}

async function loadNodeThumbnails() {
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (!node || typeof node !== 'object') continue;
        if (node.class_type === "LoadImage" || node.class_type === "LoadImageMask") {
            const filename = node.inputs?.image;
            if (filename) {
                const card = document.querySelector(`.compact-card[data-id="${id}"]`);
                if (card && !card.dataset.classType) {
                    card.dataset.classType = node.class_type;
                }
                if (card && !card.querySelector('.image-thumb-container')) {
                    updateNodeThumbnail(card, id, filename);
                }
            }
        }
    }
}

// --- THUMBNAIL ON CHANGE HOOK ---
function setupImageInputThumbnails() {
    const cards = document.querySelectorAll('.compact-card[data-id]');
    for (const card of cards) {
        const nodeId = card.dataset.id;
        const node = loadedWorkflow[nodeId];
        if (!node || !(node.class_type === "LoadImage" || node.class_type === "LoadImageMask")) continue;

        const imageInput = card.querySelector('input[data-key="image"], select[data-key="image"]');
        if (!imageInput) continue;

        if (thumbBoundInputs.has(imageInput)) continue;

        hideImageNotFoundIndicator(nodeId);

        const handler = () => {
            updateNodeThumbnail(card, nodeId, node.inputs?.image);
        };
        imageInput.addEventListener('change', handler);
        thumbBoundInputs.add(imageInput);
    }
}

// --- GROUP-AWARE NODE VISIBILITY ---
function isNodeInGroup(nodeId) {
    return customGroups.some(g => g.inputs.some(i => i.nodeId === nodeId));
}

function reShowRemovedNodes() {
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (!node || typeof node !== 'object') continue;
        const layoutEntry = loadedLayout.find(l => l.id === id);
        if (layoutEntry && !isNodeInGroup(id) && !layoutEntry.visible) {
            layoutEntry.visible = true;
        }
    }
}

// --- THUMBNAILS INSIDE GROUPS ---
function renderGroupThumbnails() {
    for (const group of customGroups) {
        for (const inputRef of group.inputs) {
            const node = loadedWorkflow[inputRef.nodeId];
            if (!node || !(node.class_type === "LoadImage" || node.class_type === "LoadImageMask")) continue;
            if (inputRef.key !== 'image') continue;

            const filename = node.inputs?.image;
            const groupCard = document.querySelector(`.compact-card[data-group-id="${group.id}"]`);
            if (!groupCard) continue;
            if (!filename || !els.result) continue;

            const existingThumb = groupCard.querySelector(`[data-group-thumb-for="${inputRef.nodeId}:${inputRef.key}"]`);
            if (existingThumb) continue;

            const container = document.createElement('div');
            container.setAttribute('data-group-thumb-for', `${inputRef.nodeId}:${inputRef.key}`);
            container.className = "absolute top-2 right-2 z-10";

            const img = document.createElement('img');
            img.src = `/view?filename=${encodeURIComponent(filename)}&type=input&t=${Date.now()}`;
            img.alt = filename;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.style.cssText = `width:36px;height:36px;object-fit:cover;border-radius:4px;border:1.5px solid #3f3f46;cursor:pointer;background:#09090b;display:block;`;

            img.onerror = () => {
                container.style.display = 'none';
                showGroupImageNotFoundIndicator(inputRef.nodeId, inputRef.key);
            };

            img.onclick = (e) => {
                e.stopPropagation();
                openModal(`/view?filename=${encodeURIComponent(filename)}&type=input&t=${Date.now()}`);            };

            container.appendChild(img);
            groupCard.appendChild(container);
        }
    }
}

function showGroupImageNotFoundIndicator(nodeId, key) {
    for (const group of customGroups) {
        const inputRef = group.inputs.find(i => i.nodeId === nodeId && i.key === key);
        if (!inputRef) continue;

        const groupCard = document.querySelector(`.compact-card[data-group-id="${group.id}"]`);
        if (!groupCard) continue;

        let indicator = null;
        for (const el of groupCard.children) {
            if (el.getAttribute && el.getAttribute('data-group-thumb-indicator') === `${nodeId}:${key}`) {
                indicator = el; break;
            }
        }
        if (indicator) return;

        const inputEl = groupCard.querySelector(`input[data-node="${nodeId}"][data-key="${key}"], select[data-node="${nodeId}"][data-key="${key}"]`);
        if (!inputEl) continue;

        inputEl.classList.add('border-red-500', 'ring-1', 'ring-red-500/50');

        indicator = document.createElement('div');
        indicator.setAttribute('data-group-thumb-indicator', `${nodeId}:${key}`);
        indicator.className = "absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-[1px] rounded text-[7px] font-bold text-red-300 uppercase tracking-widest pointer-events-none";
        indicator.textContent = "Not Found";

        const wrapper = inputEl.closest('div') || inputEl.parentElement;
        if (wrapper && !wrapper.classList.contains('relative')) {
            wrapper.style.position = 'relative';
        }
        if (wrapper) {
            wrapper.appendChild(indicator);
        } else {
            groupCard.appendChild(indicator);
        }

        console.log(`[GroupThumb] Not found: ${nodeId}/${key}`);
    }
}

function hideGroupImageNotFoundIndicator(nodeId, key) {
    for (const group of customGroups) {
        const inputRef = group.inputs.find(i => i.nodeId === nodeId && i.key === key);
        if (!inputRef) continue;

        const groupCard = document.querySelector(`.compact-card[data-group-id="${group.id}"]`);
        if (!groupCard) continue;

        let indicator = null;
        for (const el of groupCard.children) {
            if (el.getAttribute && el.getAttribute('data-group-thumb-indicator') === `${nodeId}:${key}`) {
                indicator = el; break;
            }
        }
        if (indicator) indicator.remove();

        const inputEl = groupCard.querySelector(`input[data-node="${nodeId}"][data-key="${key}"], select[data-node="${nodeId}"][data-key="${key}"]`);
        if (inputEl) {
            inputEl.classList.remove('border-red-500', 'ring-1', 'ring-red-500/50');
        }
    }
}

function setupGroupImageInputThumbnails() {
    for (const group of customGroups) {
        for (const inputRef of group.inputs) {
            const node = loadedWorkflow[inputRef.nodeId];
            if (!node || !(node.class_type === "LoadImage" || node.class_type === "LoadImageMask")) continue;
            if (inputRef.key !== 'image') continue;

            const groupCard = document.querySelector(`.compact-card[data-group-id="${group.id}"]`);
            if (!groupCard) continue;

            const imageInput = groupCard.querySelector(`input[data-node="${node.id || inputRef.nodeId}"][data-key="image"], select[data-node="${node.id || inputRef.nodeId}"][data-key="image"]`);
            if (!imageInput) continue;

            if (thumbBoundInputs.has(imageInput)) continue;

            hideGroupImageNotFoundIndicator(inputRef.nodeId, inputRef.key);

            const handler = () => {
                updateGroupThumbnail(group, inputRef.nodeId, inputRef.key, node.inputs?.image);
            };
            imageInput.addEventListener('change', handler);
            thumbBoundInputs.add(imageInput);
        }
    }
}

function updateGroupThumbnail(group, nodeId, key, filename) {
    const groupCard = document.querySelector(`.compact-card[data-group-id="${group.id}"]`);
    if (!groupCard) return;

    hideGroupImageNotFoundIndicator(nodeId, key);

    for (const el of groupCard.querySelectorAll(`[data-group-thumb-for="${nodeId}:${key}"]`)) {
        el.remove();
    }

    // Skip overlay when node already has an inline thumbnail in its cell (LoadImage/LoadImageMask cells)
    const inlineThumb = groupCard.querySelector(`[data-group-thumb-for="${nodeId}:${key}"]`);
    
    if (!filename || !els.result) return;

            const container = document.createElement('div');
            container.setAttribute('data-group-thumb-for', `${nodeId}:${key}`);
            container.className = "absolute top-2 left-2 z-10";

            const img = document.createElement('img');
            img.src = `/view?filename=${encodeURIComponent(filename)}&type=input&t=${Date.now()}`;
            img.alt = filename;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.style.cssText = `width:36px;height:36px;object-fit:cover;border-radius:4px;border:1.5px solid #3f3f46;cursor:pointer;background:#09090b;display:block;`;

            img.onerror = () => {
                container.style.display = 'none';
                showGroupImageNotFoundIndicator(nodeId, key);
            };

            img.onclick = (e) => {
                e.stopPropagation();
                openModal(`/view?filename=${encodeURIComponent(filename)}&type=input&t=${Date.now()}`);

    };

    container.appendChild(img);
    groupCard.appendChild(container);
}

// --- API HELPERS ---
export async function safeFetch(url, fallbackValue) {
    try {
        const res = await fetch(url);
        if (!res.ok) return fallbackValue;
        return await res.json();
    } catch (e) { return fallbackValue; }
}

async function saveGroups() {
    console.log("Saving groups...");
    try {
        let currentName = "workflow";
        if (loadedWorkflow && loadedWorkflow["_mini_origin"]) {
            currentName = loadedWorkflow["_mini_origin"];
        }

        const res = await fetch('/mini/save_groups', { 
            method: 'POST', 
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                filename: currentName, 
                groups: customGroups 
            }) 
        });

        if (!res.ok) throw new Error(`Server error ${res.status}`);
        console.log("Groups saved for:", currentName);
        
    } catch(e) { 
        console.error("Failed to save groups:", e);
        alert("Error saving groups: " + e.message);
    }
}

function renameGroup(id) {
    const group = customGroups.find(g => g.id === id);
    if (!group) return;

    const newName = prompt("Enter new name for this group:", group.title);
    if (newName && newName.trim().length > 0) {
        group.title = newName.trim();
        renderControls();
    }
}

// Per-type object_info cache in localStorage. Schemas rarely change (only when
// custom nodes are installed/removed), so a long TTL is safe. Types whose info
// embeds a live file list (LoadImage*) get a short TTL so new uploads appear.
const OI_TTL_STATIC = 60 * 60 * 1000;      // 1 hour
const OI_TTL_VOLATILE = 60 * 1000;         // 60s
const OI_VOLATILE_TYPES = new Set(['LoadImage', 'LoadImageMask']);

export async function getObjectInfo(nodeClass) {
    if (objectInfo[nodeClass]) return objectInfo[nodeClass];
    try {
        const cached = localStorage.getItem('mini_oi_' + nodeClass);
        if (cached) {
            const { t, v } = JSON.parse(cached);
            const ttl = OI_VOLATILE_TYPES.has(nodeClass) ? OI_TTL_VOLATILE : OI_TTL_STATIC;
            if (v && Date.now() - t < ttl) { objectInfo[nodeClass] = v; return v; }
        }
    } catch (e) { /* corrupt cache entry — ignore and refetch */ }
    try {
        const res = await fetch(`/object_info/${nodeClass}`);
        if (!res.ok) return null;
        const data = await res.json();
        if (data[nodeClass]) {
            objectInfo[nodeClass] = data[nodeClass];
            try {
                localStorage.setItem('mini_oi_' + nodeClass, JSON.stringify({ t: Date.now(), v: data[nodeClass] }));
            } catch (e) { /* quota exceeded (huge file list) — skip caching */ }
            return data[nodeClass];
        }
        return null;
    } catch (e) { return null; }
}

// The list of files a LoadImage dropdown can pick from, from the cached info.
async function getLoadImageOptions() {
    const info = await getObjectInfo('LoadImage');
    if (!info) return [];
    const raw = info.input?.required?.image;
    if (Array.isArray(raw)) return Array.isArray(raw[0]) ? raw[0] : [];
    if (raw && typeof raw === 'object' && Array.isArray(raw.options)) return raw.options;
    return [];
}

async function checkBackendForNodes() {
    if (!loadedWorkflow) return;
    const neededTypes = new Set();
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (id.startsWith('_')) continue;   // meta keys (_mini_origin etc.) are not nodes
        if (node && node.class_type) {
            neededTypes.add(node.class_type);
        } else {
            console.warn(`[DEBUG] Node ${id} has no class_type!`, node);
        }
    }
    
    const promises = [];
    console.log(`[DEBUG] Checking backend for ${neededTypes.size} unique node types...`);
    
    for (const type of neededTypes) {
        if (!objectInfo[type]) {
            console.log(`[DEBUG] Fetching info for missing type: ${type}`);
            promises.push(getObjectInfo(type));
        }
    }
    if (promises.length > 0) await Promise.all(promises);
    
    // Final check
    neededTypes.forEach(type => {
        if(!objectInfo[type]) console.error(`[DEBUG] CRITICAL: Backend has no info for node type '${type}'. This node will likely fail to render.`);
    });
}

// --- SHARED COMPONENT LOADER ---
async function loadSharedComponents() {
    try {
        const [headerRes, footerRes] = await Promise.all([
            fetch('/mini/shared/header.html?t=' + Date.now()),
            fetch('/mini/shared/footer.html?t=' + Date.now())
        ]);

        if (headerRes.ok) {
            const headerEl = document.getElementById('shared-header');
            if (headerEl) headerEl.innerHTML = await headerRes.text();
            
            // Mobile menu toggle
            const mobileBtn = document.getElementById('mobile-menu-btn');
            const dropdown = document.getElementById('mobile-menu-dropdown');
            if (mobileBtn && dropdown) {
                mobileBtn.addEventListener('click', () => {
                    if (dropdown.style.display === 'block') {
                        dropdown.style.display = 'none';
                    } else {
                        dropdown.style.display = 'block';
                    }
                });
                document.addEventListener('click', (e) => {
                    // e.target is often the <svg>/<path> inside the button, not the
                    // button itself — so test containment, not identity.
                    if (!dropdown.contains(e.target) && !mobileBtn.contains(e.target)) {
                        dropdown.style.display = 'none';
                    }
                });
            }
        }

        if (footerRes.ok) {
            const footerEl = document.getElementById('shared-footer');
            if (footerEl) footerEl.innerHTML = await footerRes.text();
        }
    } catch (e) { console.error('[Shared] Component load error:', e); }
}

async function init() {
    connectWS();
    await loadSharedComponents();
    try {
        // --- 1. DETERMINE SOURCE ---
        const urlParams = new URLSearchParams(window.location.search);
        const specificFile = urlParams.get('file');

        let wfUrl = '/mini/workflow.json?t=' + Date.now(); // Default: Resume session
        let groupsUrl = '/mini/load_groups?t=' + Date.now();
        
        if (specificFile) {
            console.log(`[Init] Loading specific workflow: ${specificFile}`);
            // Load the specific file content directly from the Workflows folder
            wfUrl = `/mini/get_workflow?filename=${encodeURIComponent(specificFile)}&t=${Date.now()}`;
            // Load groups for this specific file
            groupsUrl = `/mini/load_groups?filename=${encodeURIComponent(specificFile)}&t=${Date.now()}`;
        }

        // --- 2. FETCH DATA ---
        const wfRes = await fetch(wfUrl, { headers: { 'Cache-Control': 'no-cache' } });
        if(wfRes.ok) loadedWorkflow = await wfRes.json();
        if (!loadedWorkflow || typeof loadedWorkflow !== 'object') loadedWorkflow = {};
        // Snapshot the loaded graph so run() only uploads the edits you make.
        baselineWorkflow = JSON.parse(JSON.stringify(loadedWorkflow));

        // --- GALLERY "SEND TO WORKFLOW": apply a pre-picked image to a LoadImage node ---
        // Applied AFTER the baseline snapshot so run() treats it as an edit and
        // the server persists it to the library workflow file.
        const setImageNode = urlParams.get('set_image');
        const setImageFile = urlParams.get('image');
        if (setImageNode && setImageFile && loadedWorkflow[setImageNode] && loadedWorkflow[setImageNode].inputs) {
            const ct = loadedWorkflow[setImageNode].class_type;
            if (ct === 'LoadImage' || ct === 'LoadImageMask') {
                loadedWorkflow[setImageNode].inputs.image = setImageFile;
                console.log(`[Init] set_image: node ${setImageNode} -> ${setImageFile}`);
            }
        } else if (setImageFile) {
            // PWA share-target landing (?image=NAME with no node id): the phone's
            // share sheet POSTed an image to /mini/share_capture, which dropped
            // it in the input folder and bounced here. Feed the first LoadImage.
            for (const [sid, snode] of Object.entries(loadedWorkflow)) {
                if (snode && snode.class_type === 'LoadImage' && snode.inputs) {
                    snode.inputs.image = setImageFile;
                    console.log(`[Init] share capture: first LoadImage -> ${setImageFile}`);
                    break;
                }
            }
            logTerminal(`Shared image loaded: ${setImageFile}`, 'success');
            history.replaceState({}, '', window.location.pathname);
        }

        // Debug Log
        console.log(`[DEBUG] Loaded ${specificFile || "Session"} keys:`, Object.keys(loadedWorkflow));

        // --- 3. SCHEMAS + CONFIG IN PARALLEL ---
        // Only fetch the per-type schemas this workflow actually uses (the full
        // /object_info dump is no longer downloaded), and fetch the three config
        // files at the same time instead of three serial round-trips.
        const [/*schemas*/, newLayout, newGroups, newStyles] = await Promise.all([
            checkBackendForNodes(),
            safeFetch('/mini/layout.json?t=' + Date.now(), []),
            safeFetch(groupsUrl, []),
            safeFetch('/mini/fooocus_styles.json', [])
        ]);
        loadedLayout = newLayout;
        customGroups = newGroups;
        fooocusStyles = newStyles;
        
        // Update Header
        if (els.header) {
            // Use filename from URL if available, otherwise try to guess from SaveImage
            if (specificFile) {
                els.header.innerText = specificFile.replace('.json', '').toUpperCase();
            } else {
                const nodes = Object.values(loadedWorkflow);
                const saveNode = nodes.find(n => n && n.class_type === "SaveImage");
                if(saveNode && saveNode.inputs && saveNode.inputs.filename_prefix) {
                    els.header.innerText = saveNode.inputs.filename_prefix.split('/')[0].toUpperCase();
                }
            }
        }
        
        // --- LOOKS: this workflow's parameter presets (server-side sidecar) ---
        presetsFile = (loadedWorkflow && loadedWorkflow._mini_origin) || specificFile || '';
        await loadPresets();

        await renderControls();
        
        // IMPORTANT: If we loaded a specific file, we should update the "Active Session" 
        // silently in the background so "Resume" works next time.
        if (specificFile) {
            // We set a flag so the next Save/Run knows where this came from
            if (!loadedWorkflow._mini_origin) loadedWorkflow._mini_origin = specificFile;
            // Trigger a silent save to overwrite workflow.json with what we just loaded
            saveGroups(); 
            fetch('/mini/save_workflow', { 
                method: 'POST', 
                body: JSON.stringify(loadedWorkflow) 
            });
        }

        logTerminal(`Loaded ${Object.keys(loadedWorkflow).length} nodes${specificFile ? ` from ${specificFile}` : ''}`, "info");

    } catch(e) { 
        console.error(e); 
        alert("Initialization Error: " + e.message); 
    }
    
    if(els.genBtn) els.genBtn.onclick = run;
    if(els.stopBtn) els.stopBtn.onclick = interrupt;
    if(els.editBtn) els.editBtn.onclick = toggleEditMode;
    if(els.saveLayoutBtn) els.saveLayoutBtn.onclick = saveLayout;
    setupMainPageModal();
    setupCompareOverlay();
    setupPreviewMinimap();
    window.addEventListener('resize', scheduleRunEdges);

    // --- BATCH REEL controls ---
    const batchBtnEl = document.getElementById('batch-btn');
    if (batchBtnEl) batchBtnEl.onclick = startBatch;
    const reelCancel = document.getElementById('batch-reel-cancel');
    if (reelCancel) reelCancel.onclick = () => {
        if (!batchState || !batchState.active) return;
        batchState.cancel = true;
        fetch('/interrupt').catch(() => {});
        logTerminal('Batch cancel requested — stopping after the current pass', 'warn');
    };
    const reelClose = document.getElementById('batch-reel-close');
    if (reelClose) reelClose.onclick = () => {
        const reel = document.getElementById('batch-reel');
        if (reel) reel.classList.add('hidden');
    };

    // --- SWEEP + QUEUE MANAGER controls ---
    const sweepBtnEl = document.getElementById('sweep-btn');
    if (sweepBtnEl) sweepBtnEl.onclick = openSweepPanel;
    const queueBtnEl = document.getElementById('queue-btn');
    if (queueBtnEl) queueBtnEl.onclick = () => toggleQueuePanel(!queuePanelOpen);

    // --- DONE PING + PWA ---
    setupNotifyButton();
    registerServiceWorker();

    // --- Terminal Toggle & Clear ---
    if (els.termToggle) {
        els.termToggle.addEventListener('click', () => {
            const panel = document.getElementById('terminal-panel');
            const chev = els.termToggle.querySelector('.toggle-chevron svg');
            terminalCollapsed = !terminalCollapsed;
            panel.style.maxHeight = terminalCollapsed ? '30px' : '280px';
            chev.style.transform = terminalCollapsed ? '' : 'rotate(180deg)';
            if (!terminalCollapsed) els.termLog.scrollTop = els.termLog.scrollHeight;
        });
    }
    if (els.termClearBtn) {
        els.termClearBtn.addEventListener('click', () => {
            if (els.termLog) els.termLog.innerHTML = '';
        });
    }

    logTerminal(`Session: ${window.location.pathname}`);
}

// --- UPLOAD HELPER (EXPORTED & DECOUPLED) ---
export function handleImageUpload(nodeId, inputKey, statusElement, inputElement, onSuccessCallback) {
    // 1. Create invisible file input
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    
    fileInput.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        // 2. Prepare Upload
        const formData = new FormData();
        formData.append('image', file);
        formData.append('overwrite', 'true');

        // Visuals: Grey text, Loading state
        statusElement.innerText = "0%";
        statusElement.className = "text-[9px] font-bold text-zinc-500 ml-2";
        statusElement.classList.remove('hidden'); // Ensure visible
        
        inputElement.classList.remove('border-orange-500'); // Reset
        inputElement.classList.add('opacity-50', 'cursor-not-allowed');
        inputElement.disabled = true;

        // 3. XHR Upload (for Progress events)
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/upload/image', true);

        xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
                const percent = Math.round((ev.loaded / ev.total) * 100);
                statusElement.innerText = `${percent}%`;
            }
        };

        xhr.onload = () => {
            if (xhr.status === 200) {
                const data = JSON.parse(xhr.responseText);
                const filename = data.name; 

                // 4. Success State & Dropdown Handling
                if (inputElement.tagName === 'SELECT') {
                    // Check if option exists, if not, add it
                    let exists = Array.from(inputElement.options).some(o => o.value === filename);
                    if (!exists) {
                        const opt = document.createElement('option');
                        opt.value = filename;
                        opt.innerText = filename;
                        inputElement.appendChild(opt);
                    }
                }
                
                inputElement.value = filename;
                
                // Update State Callback
                if (onSuccessCallback) {
                    onSuccessCallback(filename);
                } else if (loadedWorkflow[nodeId] && loadedWorkflow[nodeId].inputs) {
                    // Fallback for app.js legacy calls if callback not provided
                    loadedWorkflow[nodeId].inputs[inputKey] = filename;
                }

                // A manual upload replaces the generated reference image.
                clearReferenceIf(nodeId);

                // Update thumbnail on the node card (standalone)
                const cardEl = inputElement.closest('.compact-card');
                if (cardEl && !cardEl.dataset.groupId && (loadedWorkflow[nodeId]?.class_type === "LoadImage" || loadedWorkflow[nodeId]?.class_type === "LoadImageMask")) {
                    updateNodeThumbnail(cardEl, nodeId, filename);
                }

                // Update thumbnail inside groups if this node is in a group
                for (const group of customGroups) {
                    const inputRef = group.inputs.find(i => i.nodeId === nodeId && i.key === 'image');
                    if (inputRef) {
                        updateGroupThumbnail(group, nodeId, 'image', filename);
                    }
                }

                // Visuals: Orange Border, Done Text
                inputElement.classList.remove('opacity-50', 'cursor-not-allowed');
                inputElement.disabled = false;
                inputElement.classList.add('border-orange-500', 'text-orange-200'); 
                
                statusElement.innerText = "DONE";
                statusElement.className = "text-[9px] font-bold text-orange-500 ml-2";
                setTimeout(() => statusElement.innerText = "", 2000); 

            } else {
                alert("Upload Failed");
                statusElement.innerText = "ERR";
                statusElement.className = "text-[9px] font-bold text-red-500 ml-2";
                inputElement.classList.remove('opacity-50', 'cursor-not-allowed');
                inputElement.disabled = false;
            }
        };
        
        xhr.send(formData);
    };

    fileInput.click();
}

// Four-option image sheet (paste / upload / browse input / browse output) for
// LoadImage-style inputs — shared UI lives in image-picker.js. Picking applies
// the filename to the node and re-renders (thumbnail + select follow).
function openRunImageSheet(nodeId, inputKey) {
    openImageSheet((filename) => {
        const node = loadedWorkflow[nodeId];
        if (!node || !node.inputs) return;
        node.inputs[inputKey] = filename;
        clearReferenceIf(nodeId); // a manual pick replaces the generated reference image
        renderControls();
    });
}

// --- MODAL HELPERS (EXPORTED) ---

export function openModal(src, meta) {
    if(!els.modal || !els.modalImg) return;
    els.modalImg.src = src;
    // meta = {filename, subfolder, type} when known — enables the
    // "How was this made" provenance pill on the modal.
    modalMeta = meta || null;
    const pb = document.getElementById('prov-btn');
    if (pb) pb.classList.toggle('hidden', !modalMeta);
    els.modal.classList.remove('hidden');
    setTimeout(() => els.modal.classList.remove('opacity-0'), 10);
}

export function setupModalListeners() {
    if (!els.modal || !els.closeModal) return;
    const hide = () => { 
        els.modal.classList.add('opacity-0'); 
        setTimeout(() => els.modal.classList.add('hidden'), 300); 
    };
    els.closeModal.onclick = hide;
    els.modal.onclick = (e) => { if(e.target === els.modal) hide(); };
}

function setupMainPageModal() {
    // Only runs if on the main page (checked via els.result)
    if (!els.result) return;

    setupModalListeners();
    
    els.result.onclick = () => {
        if (!els.result.src.endsWith('html') && !els.result.classList.contains('opacity-50')) {
            openModal(els.result.src, lastResultImage);
        }
    };
    const provBtn = document.getElementById('prov-btn');
    if (provBtn) provBtn.onclick = () => { if (modalMeta) showProvenance(modalMeta); };
}

function setupCompareOverlay() {
    // Only runs if on the main page (compare lives inside the result card)
    if (!els.result) return;

    if (els.compareBtn) els.compareBtn.onclick = openCompare;
    if (els.referenceBtn) els.referenceBtn.onclick = useAsReference;
    if (els.compareSlider) els.compareSlider.addEventListener('input', updateCompareSplit);
    if (els.compareClose) els.compareClose.onclick = closeCompare;

    // Centre circle drag — Pointer Events cover touch and mouse alike.
    // touch-action:none (set in HTML) stops the page scrolling while we drag.
    if (els.compareHandle) {
        const handle = els.compareHandle;
        handle.addEventListener('pointerdown', (e) => {
            compareDragging = true;
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            splitFromClientX(e.clientX);
        });
        handle.addEventListener('pointermove', (e) => {
            if (!compareDragging) return;
            splitFromClientX(e.clientX);
        });
        const endDrag = (e) => {
            if (!compareDragging) return;
            compareDragging = false;
            try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
        };
        handle.addEventListener('pointerup', endDrag);
        handle.addEventListener('pointercancel', endDrag);
    }
    if (els.compareModal) els.compareModal.addEventListener('click', (e) => {
        if (e.target === els.compareModal) closeCompare();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && els.compareModal && !els.compareModal.classList.contains('hidden')) closeCompare();
    });

    refreshCompareButton();
}

// --- WEBSOCKET & HANDLERS ---
function connectWS() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(`${proto}//${window.location.host}/ws?clientId=${clientId}`);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
        if(els.dot) { els.dot.classList.replace('bg-red-500', 'bg-green-500'); els.dot.classList.add('shadow-green-500'); }
        if(els.wsStatusDot) { els.wsStatusDot.className = 'term-dot bg-green-500'; }
        logTerminal("WS connected", "success");
    };
    socket.onclose = () => {
        if(els.dot) { els.dot.classList.replace('bg-green-500', 'bg-red-500'); els.dot.classList.remove('shadow-green-500'); }
        if(els.wsStatusDot) { els.wsStatusDot.className = 'term-dot bg-red-500'; }
        logTerminal("WS disconnected — reconnecting...", "warn");
        setTimeout(connectWS, 2000);
    };
    socket.onmessage = (e) => {
        if (e.data instanceof ArrayBuffer) {
            // Live sampling preview (UNENCODED_PREVIEW_IMAGE) — show it in the preview
            // layer while the progress % updates on top of it.
            const blob = new Blob([e.data.slice(8)], { type: 'image/jpeg' });
            const url = URL.createObjectURL(blob);
            if (els.preview) {
                if (previewUrl) URL.revokeObjectURL(previewUrl);
                previewUrl = url;
                els.preview.src = url;
                if (els.minimapImg) els.minimapImg.src = url;   // keep the floating preview in sync
                els.preview.classList.remove('hidden');
                if(els.empty) els.empty.classList.add('hidden');
                hideCompareButton();
                updateMinimap();
            }
            return;
        }
        try { handleMsg(JSON.parse(e.data)); } catch (e) {}
    };
}

// Hide the live sampling preview and free its object URL (the real result takes over).
function clearPreview() {
    if (els.preview) els.preview.classList.add('hidden');
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
}

// --- FLOATING LIVE-PREVIEW (top of screen while a generation runs) ---
// Pinned just under the headers. Only visible when a generation is in progress
// (loading-overlay showing) AND the main preview card has scrolled out of view.
function positionMinimap() {
    if (!els.minimap || !els.mainScroll) return;
    const top = els.mainScroll.getBoundingClientRect().top + 6;
    els.minimap.style.top = Math.max(0, top) + 'px';
}
function updateMinimap() {
    if (!els.minimap || !els.mainScroll) return;
    const generating = els.loading && !els.loading.classList.contains('hidden');
    const threshold = previewCard
        ? previewCard.offsetTop + previewCard.offsetHeight - 24   // ~fully scrolled away
        : 300;
    const scrolledAway = els.mainScroll.scrollTop >= threshold;
    els.minimap.classList.toggle('hidden', !(generating && scrolledAway));
}
function setupPreviewMinimap() {
    if (!els.minimap || !els.mainScroll) return;
    previewCard = document.querySelector('#main-scroll > .compact-card');
    positionMinimap();
    els.minimap.addEventListener('click', () => {
        els.mainScroll.scrollTo({ top: 0, behavior: 'smooth' });
    });
    els.mainScroll.addEventListener('scroll', updateMinimap, { passive: true });
    // The loading overlay is the single source of truth for "generation in
    // progress": it is shown in run() and hidden on finish/fail/interrupt, so
    // watching its class keeps the minimap in sync no matter which path fires.
    if (els.loading) {
        new MutationObserver(updateMinimap)
            .observe(els.loading, { attributes: true, attributeFilter: ['class'] });
    }
    window.addEventListener('resize', () => { positionMinimap(); updateMinimap(); });
    updateMinimap();
}

// --- COMPARE OVERLAY (new result vs workflow input image) ---
// Slider value = how much of the OLD image is revealed from the right edge:
// 0 = entirely new, 100 = entirely old, 50 = left half new / right half old.
// The input is dir=rtl so the native thumb sits on the split line itself.
// The LoadImage/LoadImageMask node the workflow feeds its input image through
// (the last one that has an image set). Used by both the compare overlay and the
// "use as reference" action so they target the same node.
function findInputImageNode() {
    let lastNode = null, lastId = null;
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (node && (node.class_type === 'LoadImage' || node.class_type === 'LoadImageMask') && node.inputs?.image) {
            lastNode = node; lastId = id;
        }
    }
    return lastNode ? { id: lastId, node: lastNode } : null;
}

function getInputImageSrc() {
    const f = findInputImageNode();
    if (!f) return null;
    return `/view?filename=${encodeURIComponent(f.node.inputs.image)}&type=input&t=${Date.now()}`;
}

function updateCompareSplit() {
    if (!els.compareSlider) return;
    const v = Number(els.compareSlider.value);
    if (els.compareNew) els.compareNew.style.clipPath = `inset(0 ${v}% 0 0)`;
    if (els.compareDivider) els.compareDivider.style.left = `${100 - v}%`;
    if (els.compareSlider) els.compareSlider.style.background = `linear-gradient(to left, #3b82f6 ${v}%, #27272a ${v}%)`;
}

// --- Drag the centre circle to move the split (touch + mouse via Pointer Events) ---
// The divider's left% is the pointer's x within the image area; the slider value
// (how much OLD is revealed from the right) is 100 - that, so we just rewrite the
// slider value and let updateCompareSplit() apply clip-path / divider / track.
let compareDragging = false;
function splitFromClientX(clientX) {
    if (!els.compareSlider || !els.compareNew) return;
    const container = els.compareNew.parentElement; // the relative flex-1 image area
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (!rect.width) return;
    let xPct = ((clientX - rect.left) / rect.width) * 100;
    xPct = Math.max(0, Math.min(100, xPct));
    els.compareSlider.value = Math.round(100 - xPct);
    updateCompareSplit();
}

function openCompare() {
    if (!els.compareModal || !els.compareNew || !els.compareOld) return;
    const newSrc = els.result?.src;
    const oldSrc = getInputImageSrc();
    if (!newSrc || !oldSrc) return;
    els.compareNew.src = newSrc;
    els.compareOld.src = oldSrc;
    els.compareSlider.value = 50;
    updateCompareSplit();
    els.compareModal.classList.remove('hidden');
    els.compareModal.classList.add('flex');
    setTimeout(() => els.compareModal.classList.remove('opacity-0'), 10);
}

function closeCompare() {
    if (!els.compareModal || els.compareModal.classList.contains('hidden')) return;
    els.compareModal.classList.add('opacity-0');
    setTimeout(() => { els.compareModal.classList.add('hidden'); els.compareModal.classList.remove('flex'); }, 300);
}

// Show the compare button only when both a finished result and an input image exist.
// Use the src ATTRIBUTE — an empty src would otherwise resolve to the page URL.
function refreshCompareButton() {
    if (!els.compareBtn) return;
    const hasResult = !!(els.result && els.result.getAttribute('src'));
    const ready = hasResult && !!getInputImageSrc();
    els.compareBtn.classList.toggle('hidden', !ready);
    // The reference button shares the same visibility rules as Compare.
    if (els.referenceBtn) els.referenceBtn.classList.toggle('hidden', !ready);
}

function hideCompareButton() {
    if (els.compareBtn) els.compareBtn.classList.add('hidden');
    if (els.referenceBtn) els.referenceBtn.classList.add('hidden');
}

// --- USE AS REFERENCE: feed a generated image back in as the input image ---
// Bridges the most recent output image into the Input folder (via /mini/bridge_image)
// and points the workflow's LoadImage node at it, so the next run edits that result.
// A blue highlight on the LoadImage card shows the generated image is in use.
async function useAsReference() {
    if (!lastResultImage) return;
    const target = findInputImageNode();
    if (!target) { alert('No LoadImage node found to use as reference.'); return; }

    try {
        const res = await fetch('/mini/bridge_image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                filename: lastResultImage.filename,
                subfolder: lastResultImage.subfolder || '',
                type: 'output'
            })
        });
        if (!res.ok) {
            // A 404 means the running server has a stale comfyui-mini module that
            // predates the /mini/bridge_image endpoint — a code change needs a restart.
            if (res.status === 404) throw new Error('bridge_image endpoint not found — the running ComfyUI has a stale module. Restart ComfyUI and try again.');
            throw new Error('Server error ' + res.status);
        }
        const data = await res.json();
        const newFile = data.filename;
        if (!newFile) throw new Error('Bridge returned no filename.');

        target.node.inputs.image = newFile;
        referenceNodeId = target.id;

        // The file list is cached; drop the LoadImage cache so the new file shows up.
        delete objectInfo['LoadImage'];
        try { localStorage.removeItem('mini_oi_LoadImage'); } catch (_) {}

        // Persist so the reference survives a reload (the image is already in Input).
        try {
            await fetch('/mini/save_workflow', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(loadedWorkflow)
            });
        } catch (e) { console.error('[Reference] Save failed:', e.message); }

        renderControls(); // re-render to apply the blue highlight + fresh thumbnail
        logTerminal(`Reference: using ${newFile} as the input image`, 'success');
    } catch (e) {
        logTerminal(`Use as reference failed: ${e.message}`, 'error');
        alert('Failed to use image as reference: ' + e.message);
    }
}

// Apply (or skip) the blue "generated image in use" styling for a LoadImage node.
// Called from renderControls so the highlight survives any re-render.
function applyReferenceStyle(card, nodeId) {
    if (nodeId !== referenceNodeId) return;
    card.classList.add('border-blue-500', 'ring-2', 'ring-blue-500/70');
    const header = card.querySelector(':scope > div');
    if (header) {
        const badge = document.createElement('span');
        badge.className = 'reference-badge ml-2 text-[8px] font-bold text-blue-300 bg-blue-500/15 border border-blue-500/40 rounded px-1.5 py-0.5 uppercase tracking-wider shrink-0';
        badge.textContent = 'Reference';
        header.appendChild(badge);
    }
}

// True when a LoadImage node's image was set by the "use as reference" action.
function isReferenceImage(nodeId, filename) {
    return nodeId === referenceNodeId && !!filename;
}

// Drop the reference flag when the user replaces the image by hand (upload or
// dropdown) — the blue highlight should only mean "generated image in use".
function clearReferenceIf(nodeId) {
    if (referenceNodeId === nodeId) referenceNodeId = null;
}

// --- UPDATED: Universal Dynamic Updater & Auto-Saver ---
async function updateNodeDisplay(nodeId, newData) {
    // 1. FIND ALL RELATED INPUTS
    // We search for ANY input in the DOM that belongs to this node.
    // This covers inputs inside Groups (data-node) AND inputs in Main Cards (parent data-id).
    const allRelatedInputs = Array.from(document.querySelectorAll(
        `input[data-node="${nodeId}"], textarea[data-node="${nodeId}"], select[data-node="${nodeId}"],
         .compact-card[data-id="${nodeId}"] input, .compact-card[data-id="${nodeId}"] textarea, .compact-card[data-id="${nodeId}"] select`
    ));

    if (allRelatedInputs.length === 0) {
        // Node is not currently visible on screen. 
        // We update the internal memory (loadedWorkflow) blindly so it saves correctly.
        updateInternalStateOnly(nodeId, newData);
        return;
    }

    let hasChanges = false;

    for (const [outKey, outValue] of Object.entries(newData)) {
        if (outKey === 'images') continue;

        let valToSet = Array.isArray(outValue) ? outValue[0] : outValue;
        if (typeof valToSet === 'object' && valToSet !== null) continue;

        // --- 2. RESOLVE MAPPING (Heuristics) ---
        // We need to figure out which 'data-key' (e.g. "text_0") matches this output (e.g. "text")
        let matchedKey = null;

        // A. Try Exact Match First
        if (allRelatedInputs.some(el => el.dataset.key === outKey)) {
            matchedKey = outKey;
        }
        // B. String Fallbacks (for ShowText nodes)
        else if (typeof valToSet === 'string') {
            // Priority: "text_0" -> Any TEXTAREA -> Any text input with "text/string" in name
            if (allRelatedInputs.some(el => el.dataset.key === 'text_0')) matchedKey = 'text_0';
            else {
                const textArea = allRelatedInputs.find(el => el.tagName === 'TEXTAREA');
                if (textArea) matchedKey = textArea.dataset.key;
            }
        }
        // C. Number Fallbacks (for Seeds)
        else if (typeof valToSet === 'number') {
            if (allRelatedInputs.some(el => el.dataset.key === 'seed')) matchedKey = 'seed';
            else {
                const numInput = allRelatedInputs.find(el => el.type === 'number');
                if (numInput) matchedKey = numInput.dataset.key;
            }
        }

        // --- 3. EXECUTE UPDATE ---
        if (matchedKey) {
            console.log(`[UI UPDATE] Node ${nodeId}: '${outKey}' -> '${matchedKey}' =`, valToSet);

            // Find all instances of this specific key (Group copies + Main copy)
            const targets = allRelatedInputs.filter(el => el.dataset.key === matchedKey);

            targets.forEach(el => {
                // Only update if value matches (handling loose equality for numbers)
                if (el.value != valToSet) {
                    el.value = valToSet;
                    
                    // Visual Flash
                    el.classList.add('bg-blue-900/50', 'text-white');
                    setTimeout(() => el.classList.remove('bg-blue-900/50', 'text-white'), 1000);
                }
            });

            // Update Internal Memory
            if (loadedWorkflow[nodeId] && loadedWorkflow[nodeId].inputs) {
                if (loadedWorkflow[nodeId].inputs[matchedKey] !== valToSet) {
                    loadedWorkflow[nodeId].inputs[matchedKey] = valToSet;
                    hasChanges = true;
                }
            }
        }
    }

    // --- 4. PERSIST CHANGES (Auto-Save) ---
    if (hasChanges) {
        console.log("[Auto-Save] Saving dynamic updates...");
        try {
            await fetch('/mini/save_workflow', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(loadedWorkflow)
            });
        } catch(e) { 
            console.error("Failed to auto-save dynamic updates", e); 
        }
    }
}

// Fallback helper for when nodes are hidden
function updateInternalStateOnly(nodeId, newData) {
    if (!loadedWorkflow[nodeId] || !loadedWorkflow[nodeId].inputs) return;
    
    for (const [outKey, outValue] of Object.entries(newData)) {
        if (outKey === 'images') continue;
        let val = Array.isArray(outValue) ? outValue[0] : outValue;
        if (typeof val === 'object') continue;

        // Blind guess mapping
        if (outKey === 'text' && loadedWorkflow[nodeId].inputs['text_0'] !== undefined) {
            loadedWorkflow[nodeId].inputs['text_0'] = val;
        } else if (loadedWorkflow[nodeId].inputs[outKey] !== undefined) {
            loadedWorkflow[nodeId].inputs[outKey] = val;
        }
    }
}

async function handleMsg(msg) {
    // FILTER: Block noisy messages
    const noisyTypes = ['kaytool.resources', 'crystools.monitor'];
    if (noisyTypes.includes(msg.type)) return;

    // DEBUG: Log everything else
    console.log("[WS DEBUG]", msg.type, msg.data);

    // Queue badge: every status frame carries the remaining-job count.
    if (msg.type === 'status' && msg.data && msg.data.status && msg.data.status.exec_info) {
        setQueueBadge(msg.data.status.exec_info.queue_remaining || 0);
    }

    if (msg.type === 'status' && msg.data.status.exec_info.queue_remaining === 0) {
        // EXECUTION FINISHED
        logTerminal("Execution finished", "success");
        if(els.loading) els.loading.classList.add('hidden');
        if(els.genBtn) els.genBtn.classList.remove('hidden');
        if(els.stopBtn) els.stopBtn.classList.add('hidden');
        clearPreview();
        refreshCompareButton();
        hideRunPill();
        etaState = null;
        // Phone-native feedback: a short buzz when OUR job lands (no buzz on
        // idle status frames). Best-effort — desktop browsers just no-op.
        if (hadActiveRun) { hadActiveRun = false; haptic([70, 50, 70]); }
        // Batch/peek loops sleep on the queue draining — wake them.
        const waiters = completionWaiters;
        completionWaiters = [];
        for (const w of waiters) { clearTimeout(w.timer); w.resolve(); }
        await resolvePeeksFromHistory();
        notifyDone(`${workflowLabel()} finished`);
        
        // --- TRIGGER HISTORY FETCH ---
        if (currentPromptId) {
            console.log("[DEBUG] Run finished. Fetching history for:", currentPromptId);
            await updateUIFromHistory(currentPromptId);
        }

    } else if (msg.type === 'progress') {
        const pct = Math.round((msg.data.value/msg.data.max)*100);
        if(els.progress) els.progress.innerText = `${pct}%`;
        updateRunPill(pct);
        trackProgressEta(msg.data);
        logTerminal(`Progress: ${pct}%`, "progress");

    } else if (msg.type === 'executed') {
        // 1. Handle Images
        if (msg.data.output.images) {
            const img = msg.data.output.images[0];
            logTerminal(`Image generated: ${img.filename}`, "success");
            // Remember this result so "Use as reference" can bridge it back into Input.
            lastResultImage = { filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' };
            if(els.result) {
                els.result.src = `/view?filename=${img.filename}&subfolder=${img.subfolder}&type=${img.type}&t=${Date.now()}`;
                els.result.classList.remove('opacity-50');
                if(els.empty) els.empty.classList.add('hidden');
            }
            clearPreview();
            refreshCompareButton();
        }

        // 3. Remember every image-producing node's output so cards can show a
        //    "last run" thumb. Peek nodes deliver straight onto their target.
        if (msg.data.output.images && msg.data.node !== undefined) {
            const nodeId = String(msg.data.node);
            if (nodeId === PEEK_ID) {
                // peekPrompts is keyed by the TARGET node (one peek at a time)
                const target = Object.keys(peekPrompts)[0];
                if (target) { delete peekPrompts[target]; recordRunOutput(target, msg.data.output.images, true); }
            } else {
                recordRunOutput(nodeId, msg.data.output.images, false);
            }
        }

        // 2. Handle Real-time Text Updates (Show Text, etc.)
        const updates = msg.data.ui || msg.data.output;
        if (updates) {
            updateNodeDisplay(msg.data.node, updates);
        }
    } else if (msg.type === 'execution_error') {
        const em = msg.data && (msg.data.exception_message || msg.data.error);
        logTerminal(`Execution error: ${em || 'unknown'}`, "error");
        hideRunPill();
        if (batchState && batchState.active) {
            const cur = batchState.results[batchState.results.length - 1];
            if (cur && !cur.error) cur.error = em || 'execution error';
            renderBatchReel();
        }
    }
}

async function updateUIFromHistory(pid) {
    try {
        const res = await fetch(`/history/${pid}`);
        if (!res.ok) return;

        const data = await res.json();
        
        // Structure: { "prompt_id": { "outputs": { "3": { "text": ["..."] } } } }
        const runData = data[pid];
        
        if (!runData || !runData.outputs) {
            console.log("[DEBUG] History fetched, but no 'outputs' found for", pid);
            return;
        }

        console.log("[DEBUG] History Outputs Found:", runData.outputs);

        // Iterate over every node that produced an output
        for (const [nodeId, outputs] of Object.entries(runData.outputs)) {
            updateNodeDisplay(nodeId, outputs);
        }
    } catch(e) {
        console.error("Failed to update from history:", e);
    }
}

function getSortedNodes() {
    console.group("getSortedNodes Debug"); // Groups logs in console
    let nodeIds = Object.keys(loadedWorkflow);
    let displayList = [];
    
    // 1. Process Saved Layout
    loadedLayout.forEach(item => {
        const matchId = nodeIds.find(id => String(id) === String(item.id));
        if (matchId) {
            // console.log(`[DEBUG] Found layout match for Node ${matchId}`);
            displayList.push({ id: matchId, visible: item.visible, height: item.height || 'auto' });
            nodeIds = nodeIds.filter(id => id !== matchId);
        }
    });

    // 2. Process Remaining Nodes
    nodeIds.forEach(id => {
        if (id.startsWith('_')) {
            console.log(`[DEBUG] Skipping hidden meta-node: ${id}`);
            return; 
        }
        
        const node = loadedWorkflow[id];
        if (!node || typeof node !== 'object') {
            console.warn(`[DEBUG] Invalid node structure for ID ${id}`, node);
            return; 
        }

        const type = node.class_type || "Unknown";
        
        // Define skipped types
        const skippedTypes = ['Reroute', 'PrimitiveNode', 'Note', 'Griptape Combine: Merge Texts', 'ShowText|pysssss'];
        
        if (skippedTypes.includes(type)) {
            console.log(`[DEBUG] Auto-hiding known utility node: ${id} (${type})`);
        }

        const autoVisible = !skippedTypes.includes(type);
        
        console.log(`[DEBUG] Adding new node to list: ${id} (${type})`);
        displayList.push({ id: id, visible: autoVisible, height: 'auto' });
    });

    console.log(`[DEBUG] Final Display List Count: ${displayList.length}`);
    console.groupEnd();
    // Pull the graph order from the workflow's links, not raw file order:
    // every card renders after the nodes that feed it (stable within ties).
    return topoSortList(displayList);
}

export function createInputDOM(node, key, val, def, isGroupNode = false, groupInputRef = null) {
    let input;
    let isTextArea = false;
    let isDropdown = false;
    let options = null;

    // --- 1. DETERMINE TYPE ---
    let inputDef = null;
    if (def && def.input) {
        if (def.input.required && def.input.required[key]) inputDef = def.input.required[key];
        else if (def.input.optional && def.input.optional[key]) inputDef = def.input.optional[key];
    }
    if (inputDef) {
        if (Array.isArray(inputDef) && inputDef[0] === "COMBO" && inputDef[1] && inputDef[1].options) {
            options = inputDef[1].options;
        } else if (Array.isArray(inputDef) && inputDef.length > 0 && typeof inputDef[0] === 'string' && 
                !["STRING", "INT", "FLOAT", "BOOLEAN", "IMAGE", "MODEL", "VAE", "CLIP", "CONDITIONING", "LATENT"].includes(inputDef[0])) {
             options = inputDef;
        } else if (Array.isArray(inputDef[0])) {
            options = inputDef[0];
        }
    }

    const isString = typeof val === 'string' && (val.length > 30 || key === 'text' || key.includes('prompt') || key === 'STRING');
    if (options) isDropdown = true;
    if (isString && !isDropdown) isTextArea = true;

    // --- 2. CREATE DOM ---
    if (isDropdown) {
        input = document.createElement('select');
        input.className = 'w-full input-dark rounded p-1.5 text-[10px] font-sans outline-none appearance-none cursor-pointer';
        input.style.backgroundImage = `url('data:image/svg+xml;charset=US-ASCII,<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="%23555" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>')`;
        input.style.backgroundRepeat = 'no-repeat';
        input.style.backgroundPosition = 'right 8px center';
        
        if (options) {
            options.forEach(o => {
                const opt = document.createElement('option');
                opt.value = o; 
                opt.innerText = o;
                if (o === val) opt.selected = true;
                input.appendChild(opt);
            });
        }
        input.onchange = (e) => { 
            node.inputs[key] = e.target.value; 
            if(isGroupNode) renderControls(); 
        };
    } 
    else if (isTextArea) {
        const container = document.createElement('div');
        container.className = "relative w-full h-full"; 

        input = document.createElement('textarea');
        input.className = 'w-full input-dark rounded p-1.5 text-[10px] font-sans outline-none resize-none h-full'; 
        input.value = val;
        
        if (isGroupNode && groupInputRef && groupInputRef.height) {
            input.style.height = `${groupInputRef.height}px`;
        }

        input.onchange = (e) => { node.inputs[key] = e.target.value; };
        container.appendChild(input);

        // Edit Mode Resize Handle
        if (isEditMode) {
             const resizeHandle = document.createElement('div');
             resizeHandle.className = "absolute bottom-0 right-0 w-3 h-3 bg-zinc-600/50 cursor-se-resize rounded-tl hover:bg-blue-500 z-10 touch-none select-none";
             let startY = 0; let startH = 0; let startCardH = 0; let card = null; let resizing = false;
             const applyDrag = (clientY) => {
                const dy = clientY - startY;
                const newH = Math.max(40, startH + dy);
                input.style.height = `${newH}px`;
                if(isGroupNode && groupInputRef) { groupInputRef.height = newH; } 
                else if (!isGroupNode && card) { const newCardH = Math.max(100, startCardH + dy); card.style.height = `${newCardH}px`; }
            };
            resizeHandle.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                resizing = true; startY = e.clientY; startH = input.offsetHeight;
                if (!isGroupNode) { card = container.closest('.compact-card'); if (card) startCardH = card.offsetHeight; }
                try { resizeHandle.setPointerCapture(e.pointerId); } catch (_) {}
             });
             resizeHandle.addEventListener('pointermove', (e) => { if (resizing) applyDrag(e.clientY); });
             const endResize = (e) => {
                if (!resizing) return;
                resizing = false;
                try { resizeHandle.releasePointerCapture(e.pointerId); } catch (_) {}
             };
             resizeHandle.addEventListener('pointerup', endResize);
             resizeHandle.addEventListener('pointercancel', endResize);
            container.appendChild(resizeHandle);
        }
        
        input.dataset.key = key; // Tag for updates
        return { dom: container, isTextArea, isDropdown };
    } 
    else {
        input = document.createElement('input');
        input.type = typeof val === 'number' ? 'number' : 'text';
        input.className = 'w-full input-dark rounded p-1.5 text-[10px] font-sans outline-none';
        input.value = val;
        if (typeof val === 'number') input.step = "any";
        input.onchange = (e) => { 
            let v = e.target.value;
            if (typeof val === 'number') v = Number(v);
            node.inputs[key] = v; 
            if(isGroupNode) renderControls();
        };
    }
    
    // --- FIXED: TAG ALL TYPES CORRECTLY ---
    if(input) {
        input.dataset.key = key; 
        if (isGroupNode && groupInputRef) {
            input.dataset.node = groupInputRef.nodeId;
        }
    }

    return { dom: input, isTextArea, isDropdown };
}

async function renderControls() {
    if (!els.controls) return;
    const scrollTop = els.controls.scrollTop;
    const edgesSvg = document.getElementById('run-edges');
    els.controls.innerHTML = '';
    if (edgesSvg) els.controls.appendChild(edgesSvg);   // keep the wire svg alive across re-renders
    
    // --- HEADER ---
    const controlsHeader = document.createElement('div');
    controlsHeader.className = "flex justify-between items-center mb-4 px-1";
    const filterContainer = document.createElement('label');
    filterContainer.className = "flex items-center gap-2 text-[10px] text-zinc-400 font-bold uppercase cursor-pointer select-none";
    filterContainer.innerHTML = `<input type="checkbox" class="accent-blue-500" ${showGroupsOnly ? 'checked' : ''}> Groups Only`;
    filterContainer.querySelector('input').onchange = (e) => { showGroupsOnly = e.target.checked; renderControls(); };
    controlsHeader.appendChild(filterContainer);

    // --- LOOKS (parameter presets) chips: server-side per workflow ---
    const presetWrap = document.createElement('div');
    presetWrap.className = "flex items-center gap-1 flex-wrap justify-end";
    for (const name of Object.keys(presets)) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'preset-chip';
        chip.textContent = name;
        chip.title = 'Apply look "' + name + '"';
        chip.onclick = () => applyPreset(name);
        const x = document.createElement('span');
        x.className = 'preset-x';
        x.textContent = '×';
        x.title = 'Delete look "' + name + '"';
        x.onclick = (e) => { e.stopPropagation(); deletePreset(name); };
        chip.appendChild(x);
        presetWrap.appendChild(chip);
    }
    const saveLookBtn = document.createElement('button');
    saveLookBtn.type = 'button';
    saveLookBtn.className = 'preset-chip preset-add';
    saveLookBtn.textContent = '+ Look';
    saveLookBtn.title = 'Save the current values as a look';
    saveLookBtn.onclick = () => savePreset();
    presetWrap.appendChild(saveLookBtn);
    controlsHeader.appendChild(presetWrap);

    if (isEditMode) {
        const createBtn = document.createElement('button');
        createBtn.className = isGroupingMode ? "bg-green-600 text-white px-3 py-1 rounded text-[10px] font-bold uppercase animate-pulse" : "bg-blue-600 text-white px-3 py-1 rounded text-[10px] font-bold uppercase";
        createBtn.innerText = isGroupingMode ? "Done Grouping" : "Create Group";
        createBtn.onclick = isGroupingMode ? stopGrouping : startNewGroup;
        controlsHeader.appendChild(createBtn);
    }
    els.controls.appendChild(controlsHeader);

    // --- 1. RENDER GROUPS ---
    for (const group of customGroups) {
        const card = document.createElement('div');
        const isActive = isGroupingMode && activeGroupId === group.id;
        const editStyle = isEditMode 
            ? (isActive ? 'border-dashed border-green-500 ring-1 ring-green-500' : 'border-dashed border-orange-500/50') 
            : 'border-orange-500';
        
        card.dataset.groupId = group.id;
        card.className = `compact-card relative z-10 mb-4 flex flex-col overflow-hidden min-h-[100px] border-2 ${editStyle}`;
        card.style.height = 'auto';

        const header = document.createElement('div');
        header.className = 'px-3 py-1.5 bg-orange-900/20 border-b border-orange-500/30 flex justify-between items-center shrink-0';
        const titleDiv = document.createElement('div');
        titleDiv.className = "flex items-center gap-2 min-w-0 flex-1";
        
        // Title HTML
        titleDiv.innerHTML = `<span class="text-orange-400 text-[10px]">★</span><span class="text-[10px] font-bold text-orange-200 uppercase tracking-wider truncate cursor-default">${group.title}</span>`;
        
        // --- GROUP UPLOAD ICON CHECK ---
        const imageInputRef = group.inputs.find(ref => {
            const n = loadedWorkflow[ref.nodeId];
            return n && (n.class_type === "LoadImage" || n.class_type === "LoadImageMask");
        });

        if (imageInputRef && !isEditMode) {
            const uploadBtn = document.createElement('button');
            uploadBtn.className = "text-zinc-400 hover:text-orange-400 transition-colors ml-2";
            uploadBtn.title = "Upload Image for this Group";
            uploadBtn.innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>`;
            
            const progressSpan = document.createElement('span');
            progressSpan.className = "text-[9px] font-bold text-zinc-500 ml-2 hidden";

            uploadBtn.onclick = () => {
                const inputEl = card.querySelector(`input[data-node="${imageInputRef.nodeId}"][data-key="${imageInputRef.key}"], select[data-node="${imageInputRef.nodeId}"][data-key="${imageInputRef.key}"]`);
                if(inputEl) {
                    // Uses default legacy behavior (no callback)
                    handleImageUpload(imageInputRef.nodeId, imageInputRef.key, progressSpan, inputEl);
                }
                else console.error("Could not find input element for upload!");
            };
            
            titleDiv.appendChild(uploadBtn);
            titleDiv.appendChild(progressSpan);
        }

        if (isEditMode) {
            const renameBtn = document.createElement('button');
            renameBtn.innerText = "✎"; renameBtn.className = "text-zinc-500 hover:text-white text-[10px] px-1 ml-1";
            renameBtn.onclick = () => renameGroup(group.id);
            titleDiv.appendChild(renameBtn);

            if (!isGroupingMode) {
                const addInputsBtn = document.createElement('button');
                addInputsBtn.innerText = "+"; 
                addInputsBtn.className = "text-green-500 hover:text-white font-bold text-[12px] px-1 ml-1";
                addInputsBtn.onclick = () => editExistingGroup(group.id);
                titleDiv.appendChild(addInputsBtn);
            }
        }
        header.appendChild(titleDiv);
        
        if (isEditMode) {
            const delBtn = document.createElement('button');
            delBtn.innerText = "×"; delBtn.className = "text-orange-400 font-bold hover:text-red-400 px-2";
            delBtn.onclick = () => deleteGroup(group.id);
            header.appendChild(delBtn);
        }
        card.appendChild(header);

        const body = document.createElement('div');
        body.className = 'p-3 space-y-3 flex-1 overflow-y-auto custom-scrollbar';
        
        if (group.inputs.length === 0) {
            body.innerHTML = '<div class="text-[9px] text-zinc-600 italic text-center py-2">No inputs selected.</div>';
        }

        for (let i = 0; i < group.inputs.length; i++) {
            const inputRef = group.inputs[i];
            const originalNode = loadedWorkflow[inputRef.nodeId];
            if (!originalNode) continue;
            
            if (inputRef.key === 'select_styles') {
                const wrap = createStyleSelector(originalNode, inputRef.key, null, fooocusStyles);
                if (isEditMode) {
                    const moveContainer = document.createElement('div');
                    moveContainer.className = "flex justify-end gap-1 mb-1";
                    moveContainer.innerHTML = `<button class="text-[8px] text-zinc-500 hover:text-white" onclick="moveGroupInput('${group.id}', ${i}, -1)">▲</button><button class="text-[8px] text-zinc-500 hover:text-white" onclick="moveGroupInput('${group.id}', ${i}, 1)">▼</button>`;
                    wrap.prepend(moveContainer);
                }
                body.appendChild(wrap);
                continue;
            }

            // --- IMAGE INPUT IN GROUPS: Render thumbnail + dropdown inline instead of overlay ---
            const isImageNode = (originalNode.class_type === "LoadImage" || originalNode.class_type === "LoadImageMask");
            if (isImageNode && inputRef.key === 'image') {
                const groupWrapImg = document.createElement('div');
                groupWrapImg.className = 'space-y-1';
                
                const nodeTitle2 = originalNode._meta?.title || originalNode.class_type;
                const labelRow2 = document.createElement('div');
                labelRow2.className = "flex justify-between items-baseline";
                
                let leftPart2 = `
                    <div class="flex flex-col">
                        <label class="block text-[9px] font-medium text-zinc-300 uppercase tracking-wider">${inputRef.key.replace(/_/g,' ')}</label>
                        <span class="text-[8px] text-zinc-600 truncate max-w-[100px]">${nodeTitle2}</span>
                    </div>
                `;
                
                let rightPart2 = isEditMode ? `
                    <div class="flex gap-1 ml-2">
                        <button class="text-[9px] text-zinc-500 hover:text-white px-1" onclick="moveGroupInput('${group.id}', ${i}, -1)">▲</button>
                        <button class="text-[9px] text-zinc-500 hover:text-white px-1" onclick="moveGroupInput('${group.id}', ${i}, 1)">▼</button>
                    </div>
                ` : "";
                
                labelRow2.innerHTML = leftPart2 + rightPart2;
                groupWrapImg.appendChild(labelRow2);

                const imageFilename = originalNode.inputs?.image;
                const thumbContainer = document.createElement('div');
                thumbContainer.className = "flex items-center gap-2 mt-1";

                // Thumbnail preview (always render if filename exists)
                if (imageFilename) {
                    const imgEl = document.createElement('img');
                    imgEl.src = `/view?filename=${encodeURIComponent(imageFilename)}&type=input&t=${Date.now()}`;
                    imgEl.alt = imageFilename;
                    imgEl.loading = 'lazy';
                    imgEl.decoding = 'async';
                    imgEl.style.cssText = `width:48px;height:48px;object-fit:cover;border-radius:6px;border:1.5px solid ${isReferenceImage(inputRef.nodeId, imageFilename) ? '#3b82f6' : '#3f3f46'};cursor:pointer;background:#09090b;display:block;flex-shrink:0;`;

                    imgEl.onerror = () => { showGroupImageNotFoundIndicator(inputRef.nodeId, inputRef.key); };
                    imgEl.onclick = (e) => { e.stopPropagation(); openModal(`/view?filename=${encodeURIComponent(imageFilename)}&type=input&t=${Date.now()}`); };

                    thumbContainer.appendChild(imgEl);
                }

                // Dropdown/select for choosing image — always render so user can pick one (with Favorites section at top)
                const selectEl3 = document.createElement('select');
                selectEl3.className = 'w-full input-dark rounded p-1.5 text-[10px] font-sans outline-none appearance-none cursor-pointer';
                selectEl3.dataset.node = inputRef.nodeId;
                selectEl3.dataset.key = inputRef.key;

                // Shared, cached file list — fetched once per page load (in
                // parallel with everything else), never per-node in this loop.
                const options3 = await getLoadImageOptions();
                if (options3.length > 0) {
                    await populateImageSelect(selectEl3, options3, imageFilename);
                } else if (imageFilename) {
                    // Fallback: populate with just the current filename so user has something to see
                    const oEl = document.createElement('option');
                    oEl.value = imageFilename;
                    oEl.innerText = imageFilename.replace(/\.[^/.]+$/, '');
                    oEl.selected = true;
                    selectEl3.appendChild(oEl);
                }

                selectEl3.onchange = async () => {
                    const selVal = selectEl3.value;
                    clearReferenceIf(inputRef.nodeId); // manual pick replaces the reference image
                    const favorites = await getFavorites();
                    if (selVal && !options3.includes(selVal) && favorites.includes(selVal)) {
                        try {
                            console.log(`[app] Bridging favorite "${selVal}" to input folder`);
                            const bridgeRes = await fetch('/mini/bridge_image', {
                                method: 'POST', headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ filename: selVal, type: "output" })
                            });
                            if (bridgeRes.ok) {
                                const bridgeData = await bridgeRes.json();
                                const newFile = bridgeData.file;
                                if (newFile) {
                                    originalNode.inputs[inputRef.key] = newFile;
                                    await populateImageSelect(selectEl3, options3, newFile);
                                    renderControls(); // Refresh thumbnails
                                    return;
                                }
                            } else { console.error('[app] Bridge failed:', bridgeRes.status); }
                        } catch (e) { console.error('[app] Bridge error:', e.message); }
                    }
                    originalNode.inputs[inputRef.key] = selVal;
                    renderControls(); // Refresh thumbnails
                };

                // Pick button: same four-option image sheet as the standalone card.
                const pickBtnGroup = document.createElement('button');
                pickBtnGroup.type = 'button';
                pickBtnGroup.className = 'text-zinc-500 hover:text-blue-400 transition-colors shrink-0 p-1';
                pickBtnGroup.title = 'Pick image — paste, upload or browse';
                pickBtnGroup.setAttribute('aria-label', 'Pick image for ' + inputRef.key);
                pickBtnGroup.innerHTML = `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>`;
                pickBtnGroup.onclick = () => openRunImageSheet(inputRef.nodeId, inputRef.key);

                thumbContainer.appendChild(selectEl3);
                thumbContainer.appendChild(pickBtnGroup);
                groupWrapImg.appendChild(thumbContainer);
                
                body.appendChild(groupWrapImg);
                continue;
            }

            let def = objectInfo[originalNode.class_type] || await getObjectInfo(originalNode.class_type);
            
            const groupWrap = document.createElement('div');
            groupWrap.className = 'space-y-1';
            
            const { dom, isTextArea } = createInputDOM(
                originalNode, 
                inputRef.key, 
                originalNode.inputs[inputRef.key], 
                def, 
                true, 
                inputRef
            );

            // TAG INPUT for Group Upload finding
            if (dom.tagName === 'INPUT') {
                dom.dataset.node = inputRef.nodeId;
                dom.dataset.key = inputRef.key;
            }
            
            const nodeTitle = originalNode._meta?.title || originalNode.class_type;
            const labelRow = document.createElement('div');
            labelRow.className = "flex justify-between items-baseline";
            
            let leftPart = `
                <div class="flex flex-col">
                    <label class="block text-[9px] font-medium text-zinc-300 uppercase tracking-wider">${inputRef.key.replace(/_/g,' ')}</label>
                    <span class="text-[8px] text-zinc-600 truncate max-w-[100px]">${nodeTitle}</span>
                </div>
            `;
            
            let rightPart = isEditMode ? `
                <div class="flex gap-1 ml-2">
                    <button class="text-[9px] text-zinc-500 hover:text-white px-1" onclick="moveGroupInput('${group.id}', ${i}, -1)">▲</button>
                    <button class="text-[9px] text-zinc-500 hover:text-white px-1" onclick="moveGroupInput('${group.id}', ${i}, 1)">▼</button>
                </div>
            ` : "";
            
            labelRow.innerHTML = leftPart + rightPart;
            groupWrap.appendChild(labelRow);
            groupWrap.appendChild(dom);
            if(isTextArea) groupWrap.className = "flex flex-col h-auto"; 
            body.appendChild(groupWrap);
        }
        card.appendChild(body);
        els.controls.appendChild(card);
    }

    // --- 2. RENDER NORMAL NODES ---
    if (!showGroupsOnly) {
        if (customGroups.length > 0) { const div = document.createElement('div'); div.className = "h-px bg-zinc-800 my-4 mx-2"; els.controls.appendChild(div); }
        
        const displayList = getSortedNodes();
        for (let index = 0; index < displayList.length; index++) {
            const item = displayList[index];
            const node = loadedWorkflow[item.id];
            if (!node || !node.class_type) continue;
            if (!item.visible && !isEditMode) continue;
            // Nodes inside groups stay in view: their card is the only place to
            // reach every input (e.g. adding a second input of the same node to
            // the group). The group card shows its quick copy on top.

            let def = objectInfo[node.class_type] || await getObjectInfo(node.class_type);
            
            // Collect Inputs
            let validInputs = [];
            let hasTextArea = false; 
            if (node.inputs) {
                for (let [key, val] of Object.entries(node.inputs)) {
                    if (Array.isArray(val) || (typeof val === 'object' && val !== null && !val.__value__)) continue;
                    const isString = typeof val === 'string' && (val.length > 30 || key === 'text' || key.includes('prompt') || key === 'STRING');
                    let isDropdown = false;
                    let inputDef = def?.input?.required?.[key] || def?.input?.optional?.[key];
                    if (inputDef && Array.isArray(inputDef)) {
                        if ((inputDef[0] === "COMBO" && inputDef[1]?.options) || 
                            (inputDef.every(i => typeof i === 'string') && inputDef.length > 0 && !["STRING", "INT"].includes(inputDef[0]))) {
                            isDropdown = true;
                        }
                    }
                    if (isString && !isDropdown) hasTextArea = true;
                    validInputs.push({ key, val, isTextArea: (isString && !isDropdown), isDropdown });
                }
            }
            if (validInputs.length === 0) {
                const infoCard = document.createElement('div');
                infoCard.dataset.id = item.id;
                const visibilityStyle = (!item.visible && isEditMode) ? 'opacity-40 grayscale border-red-900/30' : '';
                const editStyle = isEditMode ? 'border-dashed border-zinc-600' : '';
                infoCard.className = `compact-card relative z-0 mb-2 flex flex-col overflow-hidden min-h-[120px] ${editStyle} ${visibilityStyle}`;
                
                const header = document.createElement('div');
                header.className = 'px-3 py-1.5 bg-white/5 border-b border-[#27272a] flex justify-between items-center shrink-0';
                const title = node._meta?.title || node.class_type;
                
                const titleDiv = document.createElement('div');
                titleDiv.className = "flex items-center";
                titleDiv.innerHTML = `<span class="text-[10px] font-bold text-zinc-300 uppercase tracking-wider truncate mr-2">${(!item.visible && isEditMode) ? `(HIDDEN) ${title}` : title}</span>`;
                header.appendChild(titleDiv);

                if (isEditMode) {
                    const controls = document.createElement('div'); controls.className = "flex gap-1 shrink-0";
                    controls.innerHTML = `<button class="edit-btn" onclick="moveNode(${index}, -1)">▲</button><button class="edit-btn" onclick="moveNode(${index}, 1)">▼</button><button class="edit-btn ${item.visible ? 'text-red-400' : 'text-green-400 font-bold'}" onclick="setVisibility('${item.id}', ${!item.visible})">${item.visible ? 'Hide' : 'Show'}</button>`;
                    header.appendChild(controls);
                }
                infoCard.appendChild(header);

                const body = document.createElement('div');
                body.className = 'px-3 py-2 text-[10px] text-zinc-500 flex justify-between items-start';
                const classTypeSpan = document.createElement('span');
                classTypeSpan.textContent = node.class_type;
                classTypeSpan.title = `Class type: ${node.class_type}`;
                body.appendChild(classTypeSpan);

                if (isEditMode) {
                    const groupLabel = document.createElement('span');
                    groupLabel.className = "text-zinc-600";
                    groupLabel.textContent = isNodeInGroup(item.id) ? `Group: ${getGroupName(item.id)}` : "(no group)";
                    body.appendChild(groupLabel);
                }

                infoCard.appendChild(body);
                els.controls.appendChild(infoCard);
                continue;
            }

            const card = document.createElement('div');
            card.dataset.id = item.id; 
            const visibilityStyle = (!item.visible && isEditMode) ? 'opacity-40 grayscale border-red-900/30' : '';
            const editStyle = isEditMode ? 'border-dashed border-zinc-600' : '';
            card.className = `compact-card relative z-0 mb-2 flex flex-col overflow-hidden min-h-[120px] ${editStyle} ${visibilityStyle}`;
            card.style.height = (item.height && item.height !== 'auto') ? `${item.height}px` : 'auto';

            const header = document.createElement('div');
            header.className = 'px-3 py-1.5 bg-white/5 border-b border-[#27272a] flex justify-between items-center shrink-0';
            const title = node._meta?.title || node.class_type;
            
            const titleDiv = document.createElement('div');
            titleDiv.className = "flex items-center";
            titleDiv.innerHTML = `<span class="text-[10px] font-bold text-zinc-300 uppercase tracking-wider truncate mr-2">${(!item.visible && isEditMode) ? `(HIDDEN) ${title}` : title}</span>`;

            // --- NODE UPLOAD ICON CHECK ---
            if (node.class_type === "LoadImage" || node.class_type === "LoadImageMask") {
                if (!isEditMode) {
                    const uploadBtn = document.createElement('button');
                    uploadBtn.className = "text-zinc-500 hover:text-blue-400 transition-colors";
                    uploadBtn.title = "Upload Image";
                    uploadBtn.innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"></path></svg>`;
                    
                    const progressSpan = document.createElement('span');
                    progressSpan.className = "text-[9px] font-bold text-zinc-500 ml-2 hidden";

                    uploadBtn.onclick = () => {
                        const inputEl = card.querySelector('input[data-key="image"], select[data-key="image"]');
                        if(inputEl) handleImageUpload(item.id, 'image', progressSpan, inputEl);
                        else console.error("Could not find input element for upload!");
                    };
                    titleDiv.appendChild(uploadBtn);
                    titleDiv.appendChild(progressSpan);
                }
            }
            // Peek: throwaway run with a temp PreviewImage on this node's
            // first IMAGE output, so you can see what a step produced.
            // Available on every node whose schema says it outputs an IMAGE.
            if (!isEditMode) {
                const infoOut = def && Array.isArray(def.output) ? def.output : [];
                const hasImgOut = infoOut.some((t) => String(t) === 'IMAGE')
                    || (Array.isArray(def.output_name) && def.output_name.some((nm) => /image/i.test(String(nm))));
                if (hasImgOut) {
                    const peekBtn = document.createElement('button');
                    peekBtn.type = 'button';
                    peekBtn.className = 'text-zinc-500 hover:text-blue-400 transition-colors ml-1';
                    peekBtn.title = 'Peek: run this node alone and preview its image output';
                    peekBtn.innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"></path></svg>`;
                    peekBtn.onclick = (e) => { e.stopPropagation(); peekNode(item.id, peekOutIdx(def)); };
                    titleDiv.appendChild(peekBtn);
                }
            }
            header.appendChild(titleDiv);

            if (isEditMode) {
                const controls = document.createElement('div'); controls.className = "flex gap-1 shrink-0";
                controls.innerHTML = `<button class="edit-btn" onclick="moveNode(${index}, -1)">▲</button><button class="edit-btn" onclick="moveNode(${index}, 1)">▼</button><button class="edit-btn ${item.visible ? 'text-red-400' : 'text-green-400 font-bold'}" onclick="setVisibility('${item.id}', ${!item.visible})">${item.visible ? 'Hide' : 'Show'}</button>`;
                header.appendChild(controls);
            }
            card.appendChild(header);

            const body = document.createElement('div');
            body.className = hasTextArea ? 'p-3 flex flex-col flex-1 overflow-y-auto custom-scrollbar gap-2' : 'p-3 space-y-3 flex-1 overflow-y-auto custom-scrollbar';

            // For LoadImage/LoadImageMask, the image input renders as a dropdown + thumbnail cell below.
            const isImageNode = (node.class_type === "LoadImage" || node.class_type === "LoadImageMask");

            for (const { key, val, isTextArea } of validInputs) {

                if (node.class_type === 'easy stylesSelector' && key === 'select_styles') {
                    // ... (Styles logic kept same) ...
                    const container = document.createElement('div');
                    if (isGroupingMode && activeGroupId) {
                        const activeGroup = customGroups.find(g => g.id === activeGroupId);
                        const isChecked = activeGroup && activeGroup.inputs.some(i => i.nodeId === item.id && i.key === key);
                        const labelHtml = document.createElement('label');
                        labelHtml.className = "flex items-center gap-2 text-[9px] font-medium text-zinc-500 uppercase tracking-wider mb-1";
                        labelHtml.innerHTML = `<input type="checkbox" class="accent-orange-500 w-3 h-3" ${isChecked ? 'checked' : ''} onchange="toggleInputInGroup('${activeGroupId}', '${item.id}', '${key}')"><span>Include Styles in Group</span>`;
                        container.appendChild(labelHtml);
                    }
                    const wrap = createStyleSelector(node, key, val, fooocusStyles);
                    if (hasTextArea) wrap.className += " shrink-0";
                    container.appendChild(wrap);
                    body.appendChild(container);
                    continue;
                }

                // --- STANDALONE LoadImage IMAGE INPUT: render with favorites + thumbnail inline ---
                if (isImageNode && key === 'image') {
                    const groupImg = document.createElement('div');
                    groupImg.className = 'space-y-1';

                    let labelHtml2 = `<label class="flex items-center gap-2 text-[9px] font-medium text-zinc-500 uppercase tracking-wider">`;
                    if (isGroupingMode && activeGroupId) {
                        const activeGroup2 = customGroups.find(g => g.id === activeGroupId);
                        const isChecked2 = activeGroup2 && activeGroup2.inputs.some(i => i.nodeId === item.id && i.key === key);
                        labelHtml2 += `<input type="checkbox" class="accent-orange-500 w-3 h-3" ${isChecked2 ? 'checked' : ''} onchange="toggleInputInGroup('${activeGroupId}', '${item.id}', '${key}')">`;
                    }
                    labelHtml2 += `<span>${key.replace(/_/g,' ')}</span></label>`;
                    groupImg.innerHTML = labelHtml2;

                    const thumbWrap = document.createElement('div');
                    thumbWrap.className = "flex items-center gap-2 mt-1";

                    // Thumbnail preview (always render if filename exists)
                    if (val) {
                        const imgEl2 = document.createElement('img');
                        imgEl2.src = `/view?filename=${encodeURIComponent(val)}&type=input&t=${Date.now()}`;
                        imgEl2.alt = val;
                        imgEl2.loading = 'lazy';
                        imgEl2.decoding = 'async';
                        imgEl2.style.cssText = `width:48px;height:48px;object-fit:cover;border-radius:6px;border:1.5px solid ${isReferenceImage(item.id, val) ? '#3b82f6' : '#3f3f46'};cursor:pointer;background:#09090b;display:block;flex-shrink:0;`;

                        imgEl2.onerror = () => { showImageNotFoundIndicator(item.id, val); };
                        imgEl2.onclick = (e) => { e.stopPropagation(); openModal(`/view?filename=${encodeURIComponent(val)}&type=input&t=${Date.now()}`); };

                        thumbWrap.appendChild(imgEl2);
                    }

                    // Dropdown/select for choosing image with Favorites section at top
                    const selectStandalone = document.createElement('select');
                    selectStandalone.className = 'w-full input-dark rounded p-1.5 text-[10px] font-sans outline-none appearance-none cursor-pointer';
                    selectStandalone.dataset.key = key;

                    // Shared, cached file list (see getLoadImageOptions).
                    const options4 = await getLoadImageOptions();
                    if (options4.length > 0) {
                        await populateImageSelect(selectStandalone, options4, val);
                    } else if (val) {
                        const oEl = document.createElement('option');
                        oEl.value = val;
                        oEl.innerText = val.replace(/\.[^/.]+$/, '');
                        oEl.selected = true;
                        selectStandalone.appendChild(oEl);
                    }

                    selectStandalone.onchange = async () => {
                        const selVal = selectStandalone.value;
                        clearReferenceIf(item.id); // manual pick replaces the reference image
                        const favorites = await getFavorites();
                        if (selVal && !options4.includes(selVal) && favorites.includes(selVal)) {
                            try {
                                console.log(`[app] Bridging favorite "${selVal}" to input folder`);
                                const bridgeRes = await fetch('/mini/bridge_image', {
                                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ filename: selVal, type: "output" })
                                });
                                if (bridgeRes.ok) {
                                    const bridgeData = await bridgeRes.json();
                                    const newFile = bridgeData.filename;
                                    if (newFile) {
                                        node.inputs[key] = newFile;
                                        await populateImageSelect(selectStandalone, options4, newFile);
                                        renderControls(); // Refresh thumbnails
                                        return;
                                    }
                                } else { console.error('[app] Bridge failed:', bridgeRes.status); }
                            } catch (e) { console.error('[app] Bridge error:', e.message); }
                        }
                        node.inputs[key] = selVal;
                        renderControls(); // Refresh thumbnails
                    };

                    // Pick button: opens the four-option image sheet
                    // (paste / upload / browse input folder / browse output folder).
                    const pickBtnStandalone = document.createElement('button');
                    pickBtnStandalone.type = 'button';
                    pickBtnStandalone.className = 'text-zinc-500 hover:text-blue-400 transition-colors shrink-0 p-1';
                    pickBtnStandalone.title = 'Pick image — paste, upload or browse';
                    pickBtnStandalone.setAttribute('aria-label', 'Pick image for ' + key);
                    pickBtnStandalone.innerHTML = `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>`;
                    pickBtnStandalone.onclick = () => openRunImageSheet(item.id, key);

                    thumbWrap.appendChild(selectStandalone);
                    thumbWrap.appendChild(pickBtnStandalone);
                    groupImg.appendChild(thumbWrap);
                    body.appendChild(groupImg);
                    continue;
                }

                const group = document.createElement('div');
                if (isTextArea && hasTextArea) group.className = 'flex flex-col flex-1 min-h-[60px]'; else group.className = 'space-y-1 shrink-0';

                let labelHtml = `<label class="flex items-center gap-2 text-[9px] font-medium text-zinc-500 uppercase tracking-wider">`;
                if (isGroupingMode && activeGroupId) {
                    const activeGroup = customGroups.find(g => g.id === activeGroupId);
                    const isChecked = activeGroup && activeGroup.inputs.some(i => i.nodeId === item.id && i.key === key);
                    labelHtml += `<input type="checkbox" class="accent-orange-500 w-3 h-3" ${isChecked ? 'checked' : ''} onchange="toggleInputInGroup('${activeGroupId}', '${item.id}', '${key}')">`;
                }
                labelHtml += `<span>${key.replace(/_/g,' ')}</span></label>`;
                group.innerHTML = labelHtml;

                const { dom } = createInputDOM(node, key, val, def);
                group.appendChild(dom);
                body.appendChild(group);
            }
            card.appendChild(body);
            
            if (isEditMode) {
                const handle = document.createElement('div');
                handle.className = "h-6 w-full bg-zinc-800/50 border-t border-zinc-700/50 cursor-ns-resize flex items-center justify-center hover:bg-zinc-700 transition-colors shrink-0 touch-none";
                handle.innerHTML = `<div class="w-8 h-1 bg-zinc-500/50 rounded-full"></div>`;
                makeCardResizable(card, handle);
                card.appendChild(handle);
            }
            // Blue "reference in use" highlight (no-op unless this node is the reference).
            applyReferenceStyle(card, item.id);
            // Last-run / peek output thumbs survive re-renders via runOutputs.
            attachRunThumbs(card, item.id);
            els.controls.appendChild(card);
        }
    }
    els.controls.scrollTop = scrollTop;

    // Bind thumbnail update to image input change events (standalone nodes)
    setupImageInputThumbnails();
    
    // Render thumbnails inside groups - disabled: inline thumbnails in LoadImage cells make group overlay redundant
// setupGroupImageInputThumbnails() - disabled: inline thumbnails in LoadImage cells make group overlay redundant
    
    // Load thumbnails for any LoadImage nodes that have images loaded
    setTimeout(loadNodeThumbnails, 50);

    // Draw the elbow wires between cards (thumbnails/heights settle a beat later).
    scheduleRunEdges();
    setTimeout(scheduleRunEdges, 350);
}

// --- GRAPH STRUCTURE (ComfyUI workflow format) ---
// The workflow file stores connections as link arrays: inputs.key = [nodeId, slot].
// The run page used to drop those arrays and show cards in raw file order, so the
// graph read wrong (a Preview could sit above the node that feeds it). These
// helpers pull the real node structure out of the file: links first, then a
// stable topological order so every card renders after its sources.
const RUN_PALETTE = ["#3b82f6", "#22c55e", "#f59e0b", "#ec4899", "#14b8a6", "#a855f7", "#38bdf8", "#f97316", "#6366f1", "#eab308"];
let runSelectedEdges = new Set();   // edgeKeys whose flow pulse is on
let runEdgeRaf = 0;

// Real nodes only: skip `_`-prefixed meta keys (_mini_origin etc.) and anything
// without a class_type.
function graphEntries() {
    return Object.entries(loadedWorkflow).filter(([id, n]) => !id.startsWith('_') && n && typeof n === 'object' && n.class_type);
}
// Every connection in the graph: { from, outIdx, to, key }.
function collectLinks() {
    const links = [];
    for (const [id, node] of graphEntries()) {
        for (const [key, val] of Object.entries(node.inputs || {})) {
            if (Array.isArray(val) && val.length >= 2 && typeof val[0] === 'string' && !val[0].startsWith('_') && loadedWorkflow[val[0]]) {
                links.push({ from: val[0], outIdx: Number(val[1]) || 0, to: id, key });
            }
        }
    }
    return links;
}
// Stable topological sort over the display list: a node moves after everything
// that feeds it; ties keep the base (layout/file) order; cycles keep base order.
function topoSortList(list) {
    const idx = new Set(list.map(it => it.id));
    const deps = new Map();
    for (const l of collectLinks()) {
        if (!idx.has(l.to) || !idx.has(l.from) || l.from === l.to) continue;
        if (!deps.has(l.to)) deps.set(l.to, new Set());
        deps.get(l.to).add(l.from);
    }
    const done = new Set();
    const out = [];
    const remaining = list.slice();
    while (remaining.length) {
        let i = remaining.findIndex(it => {
            const d = deps.get(it.id);
            return !d || [...d].every(s => done.has(s));
        });
        if (i === -1) { out.push(...remaining); break; }   // cycle: keep base order
        const [it] = remaining.splice(i, 1);
        out.push(it); done.add(it.id);
    }
    return out;
}

// --- WIRE RAILS (elbow lines between cards, node-builder functions) ---
const runEdgeKey = (l) => l.from + ':' + l.outIdx + ':' + l.to + ':' + l.key;
function scheduleRunEdges() {
    if (!els.controls) return;
    if (runEdgeRaf) cancelAnimationFrame(runEdgeRaf);
    runEdgeRaf = requestAnimationFrame(() => { runEdgeRaf = 0; drawRunEdges(); });
}
// Which rendered card represents a node: its own card, or the group card when the
// node's inputs live inside a group (group section keeps working untouched).
function runCardFor(nodeId) {
    if (!els.controls) return null;
    const own = els.controls.querySelector(`.compact-card[data-id="${CSS.escape(nodeId)}"]`);
    if (own) return own;
    const g = customGroups.find(gr => gr.inputs.some(i => i.nodeId === nodeId));
    return g ? els.controls.querySelector(`.compact-card[data-group-id="${CSS.escape(g.id)}"]`) : null;
}
function drawRunEdges() {
    const svg = document.getElementById('run-edges');
    const cont = els.controls;
    if (!svg || !cont) return;
    svg.innerHTML = '';
    const links = collectLinks();
    if (!links.length) return;

    // Linked-input index per node (stagger of the input elbows on one card).
    const linkKeysOf = {};
    for (const l of links) {
        if (!linkKeysOf[l.to]) linkKeysOf[l.to] = [];
        if (!linkKeysOf[l.to].includes(l.key)) linkKeysOf[l.to].push(l.key);
    }

    const NS = 'http://www.w3.org/2000/svg';
    const wires = [];
    for (const l of links) {
        const a = runCardFor(l.from), b = runCardFor(l.to);
        if (!a || !b || a === b) continue;                       // hidden / same card: no wire
        const y1 = a.offsetTop + 16 + l.outIdx * 7;              // header centre of the source card
        const y2 = b.offsetTop + 16 + (linkKeysOf[l.to] || []).indexOf(l.key) * 7;
        wires.push({ l, x1: a.offsetLeft, x2: b.offsetLeft, y1, y2 });
    }
    if (!wires.length) return;
    wires.sort((w, z) => (w.y1 - z.y1) || (w.y2 - z.y2));

    // One shared lane: parallel verticals stack over each other so the gutter
    // stays narrow and the cards keep their width on small phones.
    const laneBase = Math.min(...wires.map(w => w.x1)) - 8;

    wires.forEach((w, i) => {
        const laneX = laneBase;
        // Each wire gets its own solid colour (palette first, then golden-angle
        // hues beyond it) so the stacked lines stay tellable apart.
        const col = i < RUN_PALETTE.length ? RUN_PALETTE[i] : 'hsl(' + Math.round((i * 137.508) % 360) + ' 75% 60%)';
        const dir = w.y2 >= w.y1 ? 1 : -1;
        const r = 5;
        const d = 'M ' + w.x1 + ' ' + w.y1 +
            ' L ' + (laneX + r) + ' ' + w.y1 +
            ' Q ' + laneX + ' ' + w.y1 + ' ' + laneX + ' ' + (w.y1 + dir * r) +
            ' L ' + laneX + ' ' + (w.y2 - dir * r) +
            ' Q ' + laneX + ' ' + w.y2 + ' ' + (laneX + r) + ' ' + w.y2 +
            ' L ' + w.x2 + ' ' + w.y2;
        const mk = (cls, width, opacity) => {
            const p = document.createElementNS(NS, 'path');
            p.setAttribute('d', d);
            p.setAttribute('fill', 'none');
            p.setAttribute('stroke', col);
            p.setAttribute('stroke-width', String(width));
            p.setAttribute('stroke-linecap', 'round');
            p.setAttribute('opacity', String(opacity));
            if (cls) p.setAttribute('class', cls);
            return p;
        };
        const sel = runSelectedEdges.has(runEdgeKey(w.l));
        const glow = mk('edge-glow' + (sel ? ' sel' : ''), 6, sel ? 0.3 : 0.14);
        glow.style.animationDelay = (i * 0.35) + 's';   // staggered breathing down the lanes
        svg.append(glow, mk(null, 2, 0.85));
        if (sel) {
            const flow = mk('edge-flow', 2.5, 0.95);
            flow.setAttribute('stroke', '#ffffff');
            svg.append(mk('edge-haze', 9, 0.18), flow);
        }
        // Wide invisible tap target: tapping a wire pulses its flow (trace it).
        const hit = mk(null, 16, 0);
        hit.setAttribute('class', 'edge-hit');
        hit.setAttribute('stroke', 'rgba(0,0,0,0)');
        hit.setAttribute('tabindex', '0');
        hit.setAttribute('role', 'button');
        hit.setAttribute('aria-label', 'Trace the wire from node ' + w.l.from + ' to ' + w.l.key.replace(/_/g, ' ') + ' on node ' + w.l.to);
        hit.onclick = () => {
            const k = runEdgeKey(w.l);
            if (runSelectedEdges.has(k)) runSelectedEdges.delete(k); else runSelectedEdges.add(k);
            drawRunEdges();
        };
        hit.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); hit.click(); } });
        svg.appendChild(hit);
    });
}

// --- GROUPING FUNCTIONS ---

function startNewGroup() {
    isGroupingMode = true;
    const newGroup = {
        id: 'group_' + Date.now(),
        title: 'New Group',
        inputs: []
    };
    customGroups.unshift(newGroup);
    activeGroupId = newGroup.id;
    showGroupsOnly = false; 
    renderControls();
}

function editExistingGroup(id) {
    isGroupingMode = true;
    activeGroupId = id;
    showGroupsOnly = false; 
    renderControls();
}

function stopGrouping() {
    isGroupingMode = false;
    activeGroupId = null;
    saveGroups();
    renderControls();
}

window.moveGroupInput = function(groupId, index, direction) {
    const group = customGroups.find(g => g.id === groupId);
    if (!group) return;

    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= group.inputs.length) return;

    [group.inputs[index], group.inputs[newIndex]] = [group.inputs[newIndex], group.inputs[index]];
    saveGroups();
    renderControls();
}

window.toggleInputInGroup = function(groupId, nodeId, key) {
    const group = customGroups.find(g => g.id === groupId);
    if (!group) return;

    const existsIdx = group.inputs.findIndex(i => i.nodeId === nodeId && i.key === key);
    if (existsIdx > -1) {
        group.inputs.splice(existsIdx, 1);
        if (!isNodeInGroup(nodeId)) {
            reShowRemovedNodes();
        }
    } else {
        group.inputs.push({ nodeId, key });
    }
    renderControls();
}

function deleteGroup(id) {
    if (!confirm("Delete this group?")) return;
    customGroups = customGroups.filter(g => g.id !== id);
    if(activeGroupId === id) {
        isGroupingMode = false;
        activeGroupId = null;
    }
    saveGroups();
    renderControls();
}

function toggleEditMode() {
    isEditMode = !isEditMode;
    if (!isEditMode) {
        isGroupingMode = false;
        activeGroupId = null;
    }
    if(els.editBtn) els.editBtn.classList.toggle('text-blue-400', isEditMode);
    if(els.saveLayoutBtn) els.saveLayoutBtn.classList.toggle('hidden', !isEditMode);
    if(els.hiddenContainer) els.hiddenContainer.classList.toggle('hidden', !isEditMode);
    renderControls();
}

function makeCardResizable(card, handle) {
    let startY = 0;
    let startHeight = 0;
    let dragging = false;
    const onDragStart = (y) => {
        startY = y;
        startHeight = card.offsetHeight;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'ns-resize';
    };
    const onDragMove = (y) => {
        const newHeight = Math.max(100, startHeight + (y - startY));
        card.style.height = `${newHeight}px`;
    };
    const onDragEnd = () => {
        dragging = false;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
    };
    // Pointer Events: one code path for touch and mouse (same as the compare split).
    // touch-action:none is already on the handle, so the page won't scroll mid-drag.
    handle.addEventListener('pointerdown', (e) => {
        if (!e.isPrimary) return; // ignore a second finger on the bar
        dragging = true;
        onDragStart(e.clientY);
        try { handle.setPointerCapture(e.pointerId); } catch (_) {}
    });
    handle.addEventListener('pointermove', (e) => { if (dragging) onDragMove(e.clientY); });
    const endDrag = (e) => {
        if (!dragging) return;
        onDragEnd();
        try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
}

// Replace your existing run() function
async function run() {
    logTerminal("Rolling...");
    showRunPill('Rolling');
    if(els.genBtn) els.genBtn.classList.add('hidden');
    if(els.stopBtn) els.stopBtn.classList.remove('hidden');
    if(els.loading) els.loading.classList.remove('hidden');
    if(els.progress) els.progress.innerText = '0%';
    clearPreview();
    closeCompare();
    hideCompareButton();

    await saveGroups();

    // 1. DIFF: send only the nodes you changed or added since load. The rest of
    //    the graph (class_type + connections) stays on the server, read from disk.
    const diffNodes = {};
    for (const id in loadedWorkflow) {
        const node = loadedWorkflow[id];
        if (!node || typeof node !== 'object') continue;
        if (id.startsWith('_')) continue;
        const base = baselineWorkflow[id];
        if (!base) {
            // New node added in the editor — not on disk yet, send it whole.
            diffNodes[id] = node;
        } else if (
            node.class_type !== base.class_type ||
            JSON.stringify(node.inputs) !== JSON.stringify(base.inputs)
        ) {
            // Existing node whose inputs (or type) changed — send it whole.
            diffNodes[id] = node;
        }
    }
    console.log(`[DEBUG] Run: sending ${Object.keys(diffNodes).length} changed/new node(s) to server.`);

    // 2. Server reads the graph from disk, applies the diff, persists it,
    //    randomises the seed and queues the prompt in-process. No full upload.
    const payload = {
        file: loadedWorkflow._mini_origin || undefined,
        nodes: diffNodes,
        client_id: clientId
    };

    try {
        const res = await fetch('/mini/run', {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        if (!res.ok) {
            let errData = null;
            try { errData = await res.json(); } catch (_) { /* non-JSON body */ }
            // Validation failures come back structured ({error, node_errors})
            // — spotlight them instead of a raw alert so you can see WHICH
            // node/field is bad and jump straight to it.
            if (res.status === 400 && errData && (errData.node_errors || errData.error)) {
                if(els.genBtn) els.genBtn.classList.remove('hidden');
                if(els.stopBtn) els.stopBtn.classList.add('hidden');
                if(els.loading) els.loading.classList.add('hidden');
                hideRunPill();
                openSpotlight(errData);
                return;
            }
            let detail = `Server Error ${res.status}`;
            if (errData) {
                const err = errData.error;
                if (typeof err === 'string' && err) detail = err;
                else if (err && typeof err === 'object' && err.message) detail = err.message;
            }
            throw new Error(detail);
        }

        const data = await res.json();
        logTerminal(`Prompt queued (id: ${data.prompt_id})`, "info");
        console.log("[DEBUG] Run Started. Prompt ID:", data.prompt_id);

        // --- CAPTURE THE ID HERE ---
        currentPromptId = data.prompt_id;
        hadActiveRun = true;
        etaState = null;

        // The server persisted these edits, so they are now the new baseline.
        baselineWorkflow = JSON.parse(JSON.stringify(loadedWorkflow));
        renderControls();
    } catch(e) {
        logTerminal(`Run failed: ${e.message}`, "error");
        alert("Run failed: " + e.message);
        console.error(e);
        if(els.genBtn) els.genBtn.classList.remove('hidden');
        if(els.stopBtn) els.stopBtn.classList.add('hidden');
        if(els.loading) els.loading.classList.add('hidden');
    }
}

// --- UPDATED STYLE SELECTOR HELPERS ---
// NOW EXPORTED FOR AUTOMATION.JS
export function createStyleSelector(node, key, val, stylesList) {
    const wrapper = document.createElement('div');
    wrapper.className = "space-y-2";
    const selectedContainer = document.createElement('div');
    selectedContainer.className = "flex flex-wrap gap-1 min-h-[20px]";
    
    // Normalize Structure
    if (Array.isArray(node.inputs[key])) {
        node.inputs[key] = { "__value__": node.inputs[key] };
    } else if (!node.inputs[key] || typeof node.inputs[key] !== 'object') {
        node.inputs[key] = { "__value__": [] };
    } else if (!node.inputs[key].__value__) {
        node.inputs[key].__value__ = [];
    }

    const stylesArray = node.inputs[key].__value__;

    const updateSelected = () => {
        selectedContainer.innerHTML = '';
        if(stylesArray.length === 0) selectedContainer.innerHTML = '<span class="text-[9px] text-zinc-600 italic">No styles selected</span>';
        
        stylesArray.forEach(s => {
            const tag = document.createElement('span');
            tag.className = "bg-blue-900/40 border border-blue-800 text-blue-100 px-1.5 py-0.5 rounded text-[9px] flex items-center gap-1 cursor-pointer hover:bg-red-900/40 hover:border-red-800 transition-colors";
            tag.innerHTML = `${s} <span class="text-[8px] opacity-50">✕</span>`;
            tag.onclick = () => {
                const idx = stylesArray.indexOf(s);
                if(idx > -1) { 
                    stylesArray.splice(idx, 1); 
                    updateSelected(); 
                }
            };
            selectedContainer.appendChild(tag);
        });
    };
    
    const addBtn = document.createElement('button');
    addBtn.className = "w-full bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-zinc-300 text-[10px] py-1.5 rounded flex items-center justify-center gap-2 transition-colors mt-2";
    addBtn.innerText = "+ Add Style";
    addBtn.onclick = () => openStyleModal(node, key, updateSelected, stylesList);

    wrapper.appendChild(document.createTextNode("Selected Styles:"));
    wrapper.appendChild(selectedContainer);
    wrapper.appendChild(addBtn);
    updateSelected();
    return wrapper;
}

export function openStyleModal(node, key, callback, stylesList) {
    const modal = document.createElement('div');
    modal.className = "fixed inset-0 z-[100] bg-black/95 flex flex-col p-4 animate-in fade-in duration-200";
    const header = document.createElement('div');
    header.className = "flex justify-between items-center mb-4 border-b border-zinc-800 pb-2";
    header.innerHTML = '<h3 class="text-zinc-200 font-bold">Select Styles</h3>';
    const closeBtn = document.createElement('button');
    closeBtn.innerHTML = '<svg class="w-6 h-6 text-zinc-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>';
    closeBtn.onclick = () => { document.body.removeChild(modal); callback(); };
    header.appendChild(closeBtn);
    modal.appendChild(header);

    const search = document.createElement('input');
    search.className = "w-full input-dark rounded p-2 mb-4 text-sm outline-none";
    search.placeholder = "Search styles...";
    modal.appendChild(search);

    const grid = document.createElement('div');
    grid.className = "flex-1 overflow-y-auto grid grid-cols-2 gap-2 content-start pb-10";
    
    const renderGrid = (filter = "") => {
        grid.innerHTML = "";
        const lowerFilter = filter.toLowerCase();
        const stylesArray = node.inputs[key].__value__;

        (stylesList || []).forEach(style => {
            if(!style.name.toLowerCase().includes(lowerFilter)) return;
            
            const isSel = stylesArray.includes(style.name);
            const card = document.createElement('div');
            card.className = `p-2 rounded border cursor-pointer flex items-center gap-2 transition-all ${isSel ? 'bg-blue-900/20 border-blue-600' : 'bg-zinc-900 border-zinc-800 hover:bg-zinc-800'}`;
            const img = document.createElement('img');
            img.src = style.thumbnail || '';
            img.className = "w-8 h-8 rounded bg-black object-cover shrink-0";
            const name = document.createElement('span');
            name.className = "text-[10px] text-zinc-300 leading-tight";
            name.innerText = style.name;
            card.append(img, name);
            card.onclick = () => {
                if(stylesArray.includes(style.name)) {
                    // Remove
                    const idx = stylesArray.indexOf(style.name);
                    if(idx > -1) stylesArray.splice(idx, 1);
                    card.className = card.className.replace('bg-blue-900/20 border-blue-600', 'bg-zinc-900 border-zinc-800');
                } else {
                    // Add
                    stylesArray.push(style.name);
                    card.className = card.className.replace('bg-zinc-900 border-zinc-800', 'bg-blue-900/20 border-blue-600');
                }
            };
            grid.appendChild(card);
        });
    };

    search.oninput = (e) => renderGrid(e.target.value);
    modal.appendChild(grid);
    document.body.appendChild(modal);
    renderGrid();
}

async function saveLayout() {
    loadedLayout = getSortedNodes(); 
    const cards = els.controls.querySelectorAll('.compact-card');
    cards.forEach(card => {
        const id = card.dataset.id;
        if (!id) return;
        const layoutItem = loadedLayout.find(item => String(item.id) === String(id));
        if (layoutItem) layoutItem.height = card.offsetHeight;
    });

    try {
        await Promise.all([
            fetch('/mini/save_layout', { method: 'POST', body: JSON.stringify(loadedLayout) }),
            saveGroups()
        ]);
        
        toggleEditMode();
        const btn = els.saveLayoutBtn;
        const originalText = btn.innerText;
        btn.innerText = "Saved!";
        setTimeout(() => btn.innerText = originalText, 2000);
        
    } catch(e) { 
        alert("Save Failed: " + e.message); 
    }
}
window.moveNode = moveNode;
window.setVisibility = setVisibility;
function moveNode(index, direction) {
    const list = getSortedNodes();
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= list.length) return;
    [list[index], list[newIndex]] = [list[newIndex], list[index]];
    loadedLayout = list;
    renderControls();
}
function setVisibility(id, visible) {
    let list = getSortedNodes(); 
    const idx = list.findIndex(x => x.id === id);
    if(idx > -1) {
        list[idx].visible = visible;
        loadedLayout = list;
        renderControls();
    }
}

async function interrupt() {
    logTerminal("Interrupting...", "warn");
    hideRunPill();
    if(els.loading) els.loading.classList.add('hidden');
    if(els.genBtn) els.genBtn.classList.remove('hidden');
    if(els.stopBtn) els.stopBtn.classList.add('hidden');
    await fetch('/interrupt', { method: 'POST' });
}

// ============================================================================
// BATCH REEL / NODE PEEK / LOOKS PRESETS / DONE PING — shared feature block
// ============================================================================

function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function workflowLabel() {
    const f = (loadedWorkflow && loadedWorkflow._mini_origin) || '';
    if (f) return String(f).replace(/\.json$/i, '');
    const t = els.header && els.header.innerText ? els.header.innerText.trim() : '';
    return t ? t.charAt(0).toLowerCase() + t.slice(1) : 'workflow';
}

// --- Persistent run pill: a small progress card pinned under the headers.
//     Unlike the live-preview minimap it stays visible no matter where you
//     scroll, and it also covers peek/batch runs (which never touch the
//     loading overlay). ---
function showRunPill(label) {
    const p = document.getElementById('run-pill');
    if (!p) return;
    const l = document.getElementById('run-pill-label');
    const bar = document.getElementById('run-pill-bar');
    const pct = document.getElementById('run-pill-pct');
    const eta = document.getElementById('run-pill-eta');
    if (l) l.textContent = label || 'Running';
    if (bar) bar.style.width = '0%';
    if (pct) pct.textContent = '0%';
    if (eta) { eta.textContent = ''; eta.classList.add('hidden'); }
    etaState = null;
    p.classList.remove('hidden');
}
function updateRunPill(pctNum) {
    const p = document.getElementById('run-pill');
    if (!p || p.classList.contains('hidden')) return;
    const bar = document.getElementById('run-pill-bar');
    const pct = document.getElementById('run-pill-pct');
    const v = Math.max(0, Math.min(100, Math.round(pctNum)));
    if (bar) bar.style.width = v + '%';
    if (pct) pct.textContent = v + '%';
}
function hideRunPill() {
    const p = document.getElementById('run-pill');
    if (p) p.classList.add('hidden');
}

// --- Done ping (Notification API; permission asked once, toggle in header) ---
function notifyDone(body) {
    if (batchState && batchState.active) return;   // a running batch pings once, at the end
    if (!notifyEnabled) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
        new Notification('ComfyUI Mini', { body: String(body || 'Run finished'), icon: '/custom_auth/mini/icons/icon-192.png', tag: 'mini-run' });
    } catch (e) { /* some browsers refuse outside a user gesture — ignore */ }
}

function setupNotifyButton() {
    const btn = document.getElementById('notify-btn');
    if (!btn) return;
    notifyEnabled = localStorage.getItem('mini_notify') === '1'
        && ('Notification' in window) && Notification.permission === 'granted';
    const sync = () => {
        btn.classList.toggle('notify-on', notifyEnabled);
        btn.title = notifyEnabled
            ? 'Done-ping is ON — you\'ll be notified when runs finish (tap to turn off)'
            : 'Notify me when a run finishes';
    };
    sync();
    btn.onclick = async () => {
        if (notifyEnabled) {
            notifyEnabled = false;
        } else {
            if (!('Notification' in window)) { logTerminal('This browser does not support notifications', 'warn'); return; }
            let perm = Notification.permission;
            if (perm !== 'granted') {
                try { perm = await Notification.requestPermission(); } catch (e) { perm = 'denied'; }
            }
            if (perm !== 'granted') { logTerminal('Notification permission was not granted', 'warn'); return; }
            notifyEnabled = true;
            try { new Notification('ComfyUI Mini', { body: 'Done-ping is on — you\'ll hear from me when runs finish.', icon: '/custom_auth/mini/icons/icon-192.png' }); } catch (e) {}
        }
        localStorage.setItem('mini_notify', notifyEnabled ? '1' : '0');
        sync();
    };
}

function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/mini/sw.js')
            .catch((e) => console.warn('[app] Service worker registration failed:', e));
    }
}

// --- LOOKS: one-tap parameter presets, stored server-side per workflow so
//     phone and PC share them (web/workflows/presets/<name>.json). ---
async function loadPresets() {
    if (!presetsFile) { presets = {}; return; }
    try {
        const res = await fetch('/mini/load_presets?filename=' + encodeURIComponent(presetsFile));
        const data = res.ok ? await res.json() : {};
        presets = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
    } catch (e) { presets = {}; }
}
async function persistPresets() {
    if (!presetsFile) return;
    try {
        await fetch('/mini/save_presets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: presetsFile, presets })
        });
    } catch (e) { console.error('[app] Preset save failed:', e); }
}
function savePreset() {
    if (!presetsFile) { logTerminal('Looks need a library workflow — save this workflow first', 'warn'); return; }
    const name = (prompt('Name this look (e.g. Fast, Final, Grainy):', '') || '').trim();
    if (!name) return;
    // Snapshot every scalar widget value of every real node (links and _meta
    // keys skipped — they're structural, not parameter choices).
    const snap = {};
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (!node || typeof node !== 'object' || !node.class_type || !node.inputs) continue;
        const values = {};
        for (const [k, v] of Object.entries(node.inputs)) {
            if (k.startsWith('_')) continue;
            if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') values[k] = v;
        }
        if (Object.keys(values).length) snap[id] = { class_type: node.class_type, values };
    }
    presets[name] = snap;
    persistPresets();
    renderControls();
    logTerminal(`Look "${name}" saved (${Object.keys(snap).length} nodes)`, 'success');
}
function applyPreset(name) {
    const snap = presets[name];
    if (!snap) return;
    let applied = 0;
    for (const [id, entry] of Object.entries(snap)) {
        let node = loadedWorkflow[id];
        // Node ids drift when the graph is edited — fall back to the first
        // node of the same class_type that still has the key.
        if (!node || node.class_type !== entry.class_type) {
            node = Object.values(loadedWorkflow).find((n) => n && n.class_type === entry.class_type && n.inputs);
        }
        if (!node || !node.inputs) continue;
        for (const [k, v] of Object.entries(entry.values || {})) {
            if (node.inputs[k] !== undefined) { node.inputs[k] = v; applied++; }
        }
    }
    renderControls();
    logTerminal(`Look "${name}" applied (${applied} values)`, 'success');
}
async function deletePreset(name) {
    if (!confirm(`Delete look "${name}"?`)) return;
    delete presets[name];
    await persistPresets();
    renderControls();
    logTerminal(`Look "${name}" deleted`, 'info');
}

// --- NODE PEEK: queue a throwaway run of just this node's subtree plus a
//     temp PreviewImage, so you can see what one step produced without
//     rewiring anything. PreviewImage writes to the temp folder (type=temp). ---
function peekOutIdx(def) {
    const outs = def && Array.isArray(def.output) ? def.output : [];
    const i = outs.findIndex((t) => String(t) === 'IMAGE');
    return i >= 0 ? i : 0;
}
function stripInputs(node) {
    const inputs = {};
    for (const [k, v] of Object.entries(node.inputs || {})) {
        if (!k.startsWith('_')) inputs[k] = v;
    }
    return inputs;
}
function collectSubtree(nodeId) {
    const out = {};
    const visit = (id) => {
        if (out[id]) return;
        const node = loadedWorkflow[id];
        if (!node || !node.class_type || !node.inputs) return;
        out[id] = node;
        for (const v of Object.values(node.inputs)) {
            // links look like [sourceNodeId, slotIndex]
            if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number') visit(v[0]);
        }
    };
    visit(nodeId);
    return out;
}
async function peekNode(nodeId, outIdx) {
    if (Object.keys(peekPrompts).length) { logTerminal('A peek is already running — give it a moment', 'warn'); return; }
    const subtree = collectSubtree(nodeId);
    if (!subtree[nodeId]) { logTerminal('Peek failed: node not found', 'error'); return; }
    const prompt = {};
    for (const [id, node] of Object.entries(subtree)) {
        prompt[id] = { class_type: node.class_type, inputs: stripInputs(node) };
    }
    prompt[PEEK_ID] = { class_type: 'PreviewImage', inputs: { images: [nodeId, outIdx] } };
    try {
        const pid = await queuePromptObj(prompt, 'peek');
        peekPrompts[nodeId] = pid;
        hadActiveRun = true;
        showRunPill('Peeking');
        logTerminal(`Peek queued on node ${nodeId}`, 'info');
    } catch (e) {
        logTerminal('Peek failed: ' + e.message, 'error');
    }
}
// Fallback for peeks whose WS "executed" frame never arrived: pull the
// PreviewImage node's output straight out of /history.
async function resolvePeeksFromHistory() {
    for (const target of Object.keys(peekPrompts)) {
        const pid = peekPrompts[target];
        try {
            const res = await fetch('/history/' + encodeURIComponent(pid));
            if (res.ok) {
                const data = await res.json();
                const entry = data[pid];
                if (entry && entry.outputs) {
                    for (const o of Object.values(entry.outputs)) {
                        if (o && Array.isArray(o.images) && o.images.length) { recordRunOutput(target, o.images, true); break; }
                    }
                }
            }
        } catch (e) { /* history miss — nothing to show */ }
        delete peekPrompts[target];
    }
}

// --- Run/peek output thumbnails on node cards ---
function viewUrl(im) {
    return '/view?filename=' + encodeURIComponent(im.filename)
        + '&subfolder=' + encodeURIComponent(im.subfolder || '')
        + '&type=' + encodeURIComponent(im.type || 'output')
        + '&t=' + Date.now();
}
function recordRunOutput(nodeId, images, isPeek) {
    if (!Array.isArray(images) || !images.length) return;
    runOutputs[nodeId] = images.map((im) => Object.assign({ peek: !!isPeek }, im));
    const sel = '#controls-container .compact-card[data-id="'
        + (window.CSS && CSS.escape ? CSS.escape(nodeId) : String(nodeId).replace(/"/g, '')) + '"]';
    const card = document.querySelector(sel);
    if (card) attachRunThumbs(card, nodeId);
}
function attachRunThumbs(card, nodeId) {
    let strip = card.querySelector('.node-run-thumbs');
    const imgs = runOutputs[nodeId];
    if (!imgs || !imgs.length) { if (strip) strip.remove(); return; }
    if (!strip) {
        strip = document.createElement('div');
        strip.className = 'node-run-thumbs';
        const headerEl = card.firstElementChild;   // the card's header bar
        if (headerEl && headerEl.after) headerEl.after(strip); else card.prepend(strip);
    }
    strip.innerHTML = '';
    for (const im of imgs) {
        const a = document.createElement('img');
        a.loading = 'lazy';
        a.decoding = 'async';
        a.src = viewUrl(im);
        a.alt = im.filename;
        a.title = (im.peek ? 'Peek · ' : 'Last run · ') + im.filename;
        a.onclick = () => { openModal(viewUrl(im), im); };
        strip.appendChild(a);
    }
}

// --- BATCH REEL: run the loaded workflow once per picked image. Each pass is
//     a plain /prompt (no library mutation, no diff persist); results collect
//     in a swipeable strip with keep (→ favorites) / discard. ---
function startBatch() {
    if (batchState && batchState.active) { logTerminal('A batch is already running', 'warn'); return; }
    openBatchPicker((list) => { runBatch(list); });
}
async function bridgePick(it) {
    // LoadImage only resolves names at the INPUT root, so anything living
    // elsewhere (output, temp, or an input SUBFOLDER) must be staged there
    // first — WITH its real subfolder, or a same-named file at the root would
    // be picked up instead (the "wrong image" bug).
    const sub = it.subfolder || it.path || '';
    if ((!it.type || it.type === 'input') && !sub) return it.filename;
    const res = await fetch('/mini/bridge_image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: it.filename, subfolder: sub, type: it.type || 'input' })
    });
    if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || ('bridge HTTP ' + res.status));
    }
    const data = await res.json();
    return data.filename;
}

// Tiny transient toast — the run page has no terminal panel, so user-facing
// failures (batch staging, etc.) surface here instead of vanishing into the
// browser console.
function showToast(msg, kind) {
    let t = document.getElementById('mini-toast');
    if (!t) {
        t = document.createElement('div');
        t.id = 'mini-toast';
        document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = (kind === 'error' ? 'mini-toast-err ' : '') + 'mini-toast-show';
    clearTimeout(t.__timer);
    t.__timer = setTimeout(() => { t.className = t.className.replace('mini-toast-show', '').trim(); }, 4500);
}
// --- Shared pass engine: batch reel (one pass per image) and parameter
// sweep (one pass per value combination) both build full prompts from the
// loaded workflow, queue them via /prompt (stamped mini_source so the queue
// manager can label them), wait on /history, and collect results in the reel. ---
function buildWorkflowPrompt(opts) {
    opts = opts || {};
    const prompt = {};
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (!node || !node.class_type) continue;
        const inputs = stripInputs(node);
        if (opts.image && (node.class_type === 'LoadImage' || node.class_type === 'LoadImageMask') && inputs.image !== undefined) {
            inputs.image = opts.image;
        }
        if (opts.overrides && opts.overrides[id]) Object.assign(inputs, opts.overrides[id]);
        // Fresh seed per pass so repeated images don't produce identical noise.
        // Sweeps skip this: a sweep compares PARAMETERS, so the seed stays put.
        if (opts.randomizeSeed && (node.class_type === 'KSampler' || node.class_type === 'KSamplerAdvanced') && typeof inputs.seed === 'number') {
            inputs.seed = Math.floor(Math.random() * 2147483647);
        }
        prompt[id] = { class_type: node.class_type, inputs };
    }
    return prompt;
}
async function queuePromptObj(promptObj, source) {
    const res = await fetch('/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: promptObj, client_id: clientId, extra_data: { preview_method: 'auto', mini_source: source || 'run' } })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err.error && (err.error.message || err.error.node_id)) || ('HTTP ' + res.status));
    }
    const data = await res.json();
    return data.prompt_id;
}
async function executePasses(passes, title) {
    if (batchState && batchState.active) { logTerminal('A batch is already running', 'warn'); return; }
    batchState = { active: true, cancel: false, passes, idx: 0, results: [], title };
    const reel = document.getElementById('batch-reel');
    if (reel) reel.classList.remove('hidden');
    const titleEl = document.getElementById('batch-reel-title');
    if (titleEl) titleEl.textContent = title + ' reel';
    renderBatchReel();
    logTerminal(`${title} started: ${passes.length} pass(es)`, 'info');
    // The reel owns feedback while it runs — one buzz at the END, not per pass
    // (each pass draining the queue would otherwise fire the done-haptic).
    hadActiveRun = false;

    for (let i = 0; i < passes.length; i++) {
        if (batchState.cancel) break;
        batchState.idx = i;
        showRunPill(`${title} ${i + 1}/${passes.length}`);
        renderBatchReel();
        let pid = null;
        try { pid = await queuePromptObj(passes[i].prompt, title.toLowerCase()); }
        catch (e) { logTerminal(`${title} pass failed to queue: ` + e.message, 'error'); }
        if (!pid) {
            batchState.results.push({ label: passes[i].label, error: 'could not queue' });
            renderBatchReel();
            continue;
        }
        const entry = await waitHistory(pid, 15 * 60 * 1000);
        const rec = { label: passes[i].label, error: null, filename: null, headline: null, images: [] };
        if (!entry) {
            rec.error = 'timed out';
        } else {
            const st = entry.status || {};
            if (st.status_str === 'error') {
                const em = (Array.isArray(st.messages) ? st.messages : [])
                    .map((m) => (Array.isArray(m) && m[2] && m[2].details) ? m[2].details : (Array.isArray(m) ? String(m[1] || '') : ''))
                    .join(' ').trim();
                rec.error = em || 'execution error';
            } else if (st.status_str === 'cancelled') {
                rec.error = 'cancelled';
            } else {
                const imgs = collectHistoryImages(entry);
                rec.images = imgs;
                // Headline image: prefer a SaveImage node's output, else the last.
                if (entry.outputs) {
                    for (const [nid, o] of Object.entries(entry.outputs)) {
                        const n = loadedWorkflow[nid];
                        if (o && Array.isArray(o.images) && o.images.length && n && n.class_type === 'SaveImage') {
                            rec.headline = o.images[o.images.length - 1];
                        }
                    }
                }
                if (!rec.headline && imgs.length) rec.headline = imgs[imgs.length - 1];
                rec.filename = rec.headline ? rec.headline.filename : null;
            }
        }
        batchState.results.push(rec);
        renderBatchReel();
    }

    const wasCancelled = batchState.cancel;
    batchState.active = false;
    hideRunPill();
    logTerminal(wasCancelled ? `${title} cancelled` : `${title} finished: ${batchState.results.length} result(s)`, wasCancelled ? 'warn' : 'success');
    showToast(wasCancelled ? `${title} cancelled` : `${title} finished: ${batchState.results.length} result(s)`);
    notifyDone(`${title} of ${passes.length} pass(es) finished`);
    if (!wasCancelled) haptic([70, 50, 70, 50, 140]);
}
async function runBatch(list) {
    const images = [];
    for (const it of list) {
        try { images.push(await bridgePick(it)); }
        catch (e) {
            logTerminal(`Could not stage ${it.filename}: ${e.message}`, 'error');
            showToast(`Could not stage ${it.filename}: ${e.message}`, 'error');
        }
    }
    if (!images.length) {
        logTerminal('Batch: no images selected', 'warn');
        showToast('Batch: no images could be staged', 'error');
        return;
    }
    showToast(`Batching ${images.length} image(s)…`);
    const passes = images.map((img) => ({
        label: img,
        prompt: buildWorkflowPrompt({ image: img, randomizeSeed: true }),
    }));
    await executePasses(passes, 'Batch');
}
// Poll /history/{pid} until the entry shows up (works even if the WS dropped).
function waitHistory(pid, timeoutMs) {
    return new Promise((resolve) => {
        const started = Date.now();
        const tick = async () => {
            try {
                const res = await fetch('/history/' + encodeURIComponent(pid));
                if (res.ok) {
                    const data = await res.json();
                    if (data[pid]) { resolve(data[pid]); return; }
                }
            } catch (e) { /* keep polling */ }
            if (Date.now() - started > timeoutMs) { resolve(null); return; }
            setTimeout(tick, 700);
        };
        tick();
    });
}
function collectHistoryImages(entry) {
    const out = [];
    if (!entry || !entry.outputs) return out;
    for (const o of Object.values(entry.outputs)) {
        if (o && Array.isArray(o.images)) out.push(...o.images);
    }
    return out;
}
function renderBatchReel() {
    const strip = document.getElementById('batch-reel-strip');
    const prog = document.getElementById('batch-reel-progress');
    if (!strip || !batchState) return;
    const total = batchState.passes.length;
    if (prog) prog.textContent = `${Math.min(batchState.idx + (batchState.active ? 1 : 0), total)}/${total}`;
    strip.innerHTML = '';
    batchState.results.forEach((rec, i) => {
        const card = document.createElement('div');
        card.className = 'batch-card' + (rec.error ? ' batch-err' : '') + (rec.kept ? ' batch-kept' : '');
        if (rec.error) {
            card.innerHTML = `<div class="batch-card-img batch-card-none">✕</div>`
                + `<div class="batch-card-name" title="${esc(rec.label)}">${esc(rec.label)}</div>`
                + `<div class="batch-card-err-msg">${esc(String(rec.error).slice(0, 80))}</div>`;
        } else {
            const src = rec.headline ? viewUrl(rec.headline) : '';
            card.innerHTML = `<div class="batch-card-imgwrap"><img class="batch-card-img" loading="lazy" src="${src}" alt="">`
                + `<span class="batch-card-zoom" aria-hidden="true"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v6m3-3H7"></path></svg></span></div>`
                + `<div class="batch-card-name" title="${esc(rec.label)}">${esc(rec.label)}</div>`;
            // Tap the thumbnail to pop the full-size image up for a closer look
            // before deciding keep/discard. (The modal sits above the reel.)
            const imgWrap = card.querySelector('.batch-card-imgwrap');
            imgWrap.title = 'View full size';
            imgWrap.onclick = () => { if (rec.headline) openModal(viewUrl(rec.headline), rec.headline); };
            const btns = document.createElement('div');
            btns.className = 'batch-card-btns';
            const keep = document.createElement('button');
            keep.type = 'button';
            keep.className = 'batch-keep' + (rec.kept ? ' on' : '');
            keep.textContent = rec.kept ? '★ Kept' : '★ Keep';
            keep.title = 'Keep = add the result to favorites';
            keep.onclick = async () => {
                rec.kept = !rec.kept;
                if (rec.kept && rec.filename) {
                    const favs = await getFavorites();
                    if (!favs.includes(rec.filename)) await setFavorites(favs.concat([rec.filename]));
                }
                renderBatchReel();
            };
            const drop = document.createElement('button');
            drop.type = 'button';
            drop.className = 'batch-drop';
            drop.textContent = '✕';
            drop.title = 'Discard this result';
            drop.onclick = () => { batchState.results.splice(i, 1); renderBatchReel(); };
            btns.append(keep, drop);
            card.appendChild(btns);
        }
        strip.appendChild(card);
    });
}

// ============================================================================
// PROVENANCE / QUEUE MANAGER / PARAMETER SWEEP / VALIDATION SPOTLIGHT /
// PHONE FEEDBACK (ETA + haptics) — shared feature block
// ============================================================================

// --- phone-native feedback: best-effort vibration on completion ---
function haptic(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* desktop no-ops */ }
}

// --- ETA readout: sample the pace of sampling-step progress frames and
// project the remaining time onto the run pill. Resets per prompt. ---
function trackProgressEta(data) {
    const el = document.getElementById('run-pill-eta');
    if (!el) return;
    const v = Number(data && data.value), mx = Number(data && data.max);
    if (!isFinite(v) || !isFinite(mx) || mx <= 0) return;
    const now = Date.now();
    if (!etaState || v <= etaState.lastValue) {
        etaState = { lastValue: v, lastTime: now, ema: 0 };
    } else {
        const stepMs = now - etaState.lastTime;
        etaState.ema = etaState.ema ? etaState.ema * 0.5 + stepMs * 0.5 : stepMs;
        etaState.lastValue = v;
        etaState.lastTime = now;
    }
    const etaMs = Math.max(0, mx - v) * etaState.ema;
    if (etaMs > 1500) { el.textContent = '~' + fmtEta(etaMs); el.classList.remove('hidden'); }
    else { el.textContent = ''; el.classList.add('hidden'); }
}
function fmtEta(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return s + 's';
    return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
}

// --- PROVENANCE: "How was this made?" — the PNG's embedded ComfyUI prompt +
// workflow chunks, summarised server-side into a compact node recipe. ---
let provDom = null;
function ensureProvDom() {
    if (provDom) return provDom;
    const scrim = document.createElement('div');
    scrim.className = 'mini-scrim hidden';
    scrim.style.zIndex = '150';   // above the fullscreen image modal (100)
    scrim.setAttribute('role', 'presentation');
    scrim.innerHTML = '<div class="mini-sheet" role="dialog" aria-modal="true" aria-label="Image provenance">'
        + '<div class="mini-head"><span class="mini-title" id="prov-title">How was this made</span>'
        + '<button class="mini-x" id="prov-x" type="button" title="Close" aria-label="Close">✕</button></div>'
        + '<div class="mini-body" id="prov-body"></div></div>';
    document.body.appendChild(scrim);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) closeProvenance(); });
    scrim.querySelector('#prov-x').onclick = closeProvenance;
    provDom = scrim;
    return scrim;
}
function closeProvenance() { if (provDom) provDom.classList.add('hidden'); }
// Order nodes so sources come before the nodes that consume them (Kahn);
// anything left over (cycles) keeps its original order.
function topoNodes(nodes, links) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const deps = new Map(nodes.map((n) => [n.id, []]));
    for (const l of links || []) {
        if (deps.has(l.to) && byId.has(l.from)) deps.get(l.to).push(l.from);
    }
    const out = []; const seen = new Set();
    const remaining = new Set(nodes.map((n) => n.id));
    while (remaining.size) {
        let progressed = false;
        for (const id of [...remaining]) {
            if (deps.get(id).every((d) => seen.has(d))) {
                out.push(byId.get(id)); seen.add(id); remaining.delete(id); progressed = true;
            }
        }
        if (!progressed) { for (const id of remaining) out.push(byId.get(id)); break; }
    }
    return out;
}
async function showProvenance(meta) {
    const scrim = ensureProvDom();
    const body = scrim.querySelector('#prov-body');
    scrim.querySelector('#prov-title').textContent = meta.filename || 'Provenance';
    scrim.classList.remove('hidden');
    body.innerHTML = '<div class="mini-empty">Reading image metadata…</div>';
    try {
        const q = new URLSearchParams({ filename: meta.filename || '', path: meta.subfolder || '', type: meta.type || 'output' });
        const res = await fetch('/mini/provenance?' + q.toString());
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        if (!data.has_meta) {
            body.innerHTML = '<div class="mini-empty">This image carries no ComfyUI metadata.<br>It wasn\'t produced by a run this server can see.</div>';
            return;
        }
        const nodes = topoNodes(data.nodes || [], data.links || []);
        let html = '';
        for (const n of nodes) {
            html += '<div class="pv-node"><div class="pv-title">#' + esc(n.id) + ' · ' + esc(n.title || '') + '</div>'
                + '<div class="pv-ct">' + esc(n.class_type || '') + '</div>';
            if (n.values && n.values.length) html += '<div class="pv-vals">' + esc(n.values.join('\n')) + '</div>';
            html += '</div>';
        }
        if (data.links && data.links.length) {
            html += '<div class="mini-sec">Wiring</div>';
            const byId = new Map((data.nodes || []).map((n) => [n.id, n.title || n.class_type]));
            for (const l of data.links) {
                html += '<div class="pv-link">' + esc(byId.get(l.from) || ('#' + l.from)) + ' → '
                    + esc(byId.get(l.to) || ('#' + l.to)) + ' <span class="pv-ct">(' + esc(l.input) + ')</span></div>';
            }
        }
        body.innerHTML = html;
    } catch (e) {
        body.innerHTML = '<div class="mini-empty">Could not read provenance: ' + esc(e.message) + '</div>';
    }
}

// --- QUEUE MANAGER: what's running / pending, with remove + interrupt. ---
let queuePanelOpen = false;
let queueTimer = null;
let queueDom = null;
function ensureQueueDom() {
    if (queueDom) return queueDom;
    const scrim = document.createElement('div');
    scrim.className = 'mini-scrim hidden';
    scrim.setAttribute('role', 'presentation');
    scrim.innerHTML = '<div class="mini-sheet" role="dialog" aria-modal="true" aria-label="Queue manager">'
        + '<div class="mini-head"><span class="mini-title">Queue</span>'
        + '<button class="mini-x" id="queue-x" type="button" title="Close" aria-label="Close">✕</button></div>'
        + '<div class="mini-body"></div>'
        + '<div class="mini-foot">'
        + '<button class="mini-btn danger" id="queue-interrupt" type="button">Interrupt current</button>'
        + '<button class="mini-btn danger" id="queue-clear" type="button">Clear pending</button>'
        + '</div></div>';
    document.body.appendChild(scrim);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) toggleQueuePanel(false); });
    scrim.querySelector('#queue-x').onclick = () => toggleQueuePanel(false);
    scrim.querySelector('#queue-interrupt').onclick = async () => {
        try { await fetch('/interrupt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ignore */ }
        refreshQueueView();
    };
    scrim.querySelector('#queue-clear').onclick = async () => {
        try { await fetch('/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clear: true }) }); } catch (e) { /* ignore */ }
        refreshQueueView();
    };
    queueDom = scrim;
    return scrim;
}
function setQueueBadge(n) {
    const b = document.getElementById('queue-badge');
    if (!b) return;
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('hidden', !n);
}
function timeAgoStr(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + 's ago';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm ago';
    return Math.floor(m / 60) + 'h ago';
}
async function refreshQueueView() {
    if (!queueDom || queueDom.classList.contains('hidden')) return;
    const body = queueDom.querySelector('.mini-body');
    try {
        const res = await fetch('/mini/queue_view', { headers: { 'Cache-Control': 'no-cache' } });
        const data = res.ok ? await res.json() : {};
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        const running = data.running || [], pending = data.pending || [];
        setQueueBadge(running.length + pending.length);
        body.innerHTML = '';
        const sec = (t) => { const d = document.createElement('div'); d.className = 'mini-sec'; d.textContent = t; return d; };
        const empty = (t) => { const d = document.createElement('div'); d.className = 'mini-empty'; d.textContent = t; return d; };
        body.appendChild(sec('Running'));
        if (!running.length) body.appendChild(empty('Nothing running'));
        for (const it of running) body.appendChild(qRow(it, true));
        body.appendChild(sec('Pending'));
        if (!pending.length) body.appendChild(empty('Queue is empty'));
        for (const it of pending) body.appendChild(qRow(it, false));
        queueDom.querySelector('#queue-interrupt').disabled = !running.length;
        queueDom.querySelector('#queue-clear').disabled = !pending.length;
    } catch (e) {
        body.innerHTML = '<div class="mini-empty">Could not load the queue: ' + esc(e.message) + '</div>';
    }
}
function qRow(it, running) {
    const row = document.createElement('div');
    row.className = 'q-row';
    const classes = it.classes || [];
    const more = (it.node_count || 0) > classes.length ? ' …' : '';
    const ago = it.create_time ? timeAgoStr(Date.now() - it.create_time) : '';
    row.innerHTML = (running ? '<span class="q-run-dot"></span>' : '')
        + '<span class="q-num">#' + esc(String(it.number != null ? it.number : '')) + '</span>'
        + (it.source ? '<span class="q-src">' + esc(it.source) + '</span>' : '')
        + '<div class="q-info"><div class="q-classes">' + esc(classes.join(', ') || '(unknown)') + more + '</div>'
        + '<div class="q-meta">' + esc(String(it.prompt_id || '').slice(0, 8)) + (ago ? ' · ' + esc(ago) : '') + '</div></div>';
    if (!running) {
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'q-del'; del.textContent = '✕';
        del.title = 'Remove from queue';
        del.onclick = async () => {
            try {
                await fetch('/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delete: [it.prompt_id] }) });
            } catch (e) { /* ignore */ }
            refreshQueueView();
        };
        row.appendChild(del);
    }
    return row;
}
function toggleQueuePanel(open) {
    const dom = ensureQueueDom();
    queuePanelOpen = !!open;
    dom.classList.toggle('hidden', !queuePanelOpen);
    clearInterval(queueTimer);
    queueTimer = null;
    if (queuePanelOpen) {
        refreshQueueView();
        queueTimer = setInterval(refreshQueueView, 2500);
    }
}

// --- PARAMETER SWEEP: pick up to three widget values, queue one pass per
// combination through the same reel the batch uses. Seeds stay put so the
// comparison isolates the swept parameters. ---
let sweepDom = null;
let sweepSlots = [{ candIndex: -1, text: '' }, { candIndex: -1, text: '' }, { candIndex: -1, text: '' }];
function sweepCandidates() {
    const out = [];
    for (const [id, node] of Object.entries(loadedWorkflow)) {
        if (!node || !node.class_type || id.startsWith('_')) continue;
        if (node.class_type === 'MiniGroup' || node.class_type === 'Note' || node.class_type === 'AppInfo') continue;
        const title = (node._meta && node._meta.title) || node.class_type;
        for (const [k, v] of Object.entries(node.inputs || {})) {
            if (k.startsWith('_')) continue;
            // skip link inputs ([sourceId, slot]) and non-scalars
            if (Array.isArray(v)) continue;
            if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
                out.push({ nodeId: id, key: k, label: title + ' · ' + k, value: v });
            }
        }
    }
    return out;
}
function fmtVal(v) {
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    const s = String(v);
    return s.length > 28 ? s.slice(0, 25) + '…' : s;
}
// "20, 30" -> [20,30]; "8-24-4" -> [8,12,16,20,24]; anything else stays literal.
function parseSweepValues(text, sample) {
    const numeric = typeof sample === 'number';
    const parts = String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
    const out = [];
    for (const p of parts) {
        const m = numeric ? p.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?))?$/) : null;
        if (m) {
            const a = parseFloat(m[1]), b = parseFloat(m[2]);
            let step = m[3] !== undefined ? parseFloat(m[3]) : (Number.isInteger(a) && Number.isInteger(b) ? 1 : 0.1);
            if (step <= 0 || a > b) { out.push(numeric ? parseFloat(p) : p); continue; }
            const dec = (String(a).includes('.') || String(b).includes('.') || String(step).includes('.')) ? 4 : 0;
            for (let v = a; v <= b + 1e-9 && out.length < 32; v += step) out.push(dec ? Number(v.toFixed(dec)) : Math.round(v));
        } else if (numeric && /^-?\d+(\.\d+)?$/.test(p)) {
            out.push(parseFloat(p));
        } else {
            out.push(p);
        }
    }
    return out.slice(0, 32);
}
function buildSweepCombos(slots) {
    let combos = [{ overrides: {}, label: '' }];
    for (const s of slots) {
        const next = [];
        for (const c of combos) {
            for (const v of s.values) {
                const ov = Object.assign({}, c.overrides);
                ov[s.cand.nodeId] = Object.assign({}, ov[s.cand.nodeId] || {}, { [s.cand.key]: v });
                const lbl = c.label ? c.label + ' · ' + s.cand.key + '=' + fmtVal(v) : s.cand.key + '=' + fmtVal(v);
                next.push({ overrides: ov, label: lbl });
                if (next.length > 64) break;
            }
            if (next.length > 64) break;
        }
        combos = next;
    }
    return combos;
}
function currentCombos() {
    const cands = sweepCandidates();
    const slots = [];
    for (const s of sweepSlots) {
        if (s.candIndex < 0 || !cands[s.candIndex]) continue;
        const c = cands[s.candIndex];
        const values = parseSweepValues(s.text, c.value);
        if (values.length) slots.push({ cand: c, values });
    }
    if (!slots.length) return [];
    const product = slots.reduce((acc, s) => acc * s.values.length, 1);
    if (product > 500) return null;   // too big to even build — flag it
    return buildSweepCombos(slots).slice(0, 64);
}
function ensureSweepDom() {
    if (sweepDom) return sweepDom;
    const scrim = document.createElement('div');
    scrim.className = 'mini-scrim hidden';
    scrim.setAttribute('role', 'presentation');
    scrim.innerHTML = '<div class="mini-sheet" role="dialog" aria-modal="true" aria-label="Parameter sweep">'
        + '<div class="mini-head"><span class="mini-title">Parameter sweep</span>'
        + '<button class="mini-x" id="sweep-x" type="button" title="Close" aria-label="Close">✕</button></div>'
        + '<div class="mini-body" id="sweep-body"></div>'
        + '<div class="sw-count" id="sweep-count"></div>'
        + '<div class="mini-foot">'
        + '<button class="mini-btn" id="sweep-reset" type="button">Reset</button>'
        + '<button class="mini-btn primary" id="sweep-go" type="button" disabled>Queue sweep</button>'
        + '</div></div>';
    document.body.appendChild(scrim);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) closeSweepPanel(); });
    scrim.querySelector('#sweep-x').onclick = closeSweepPanel;
    scrim.querySelector('#sweep-reset').onclick = () => openSweepPanel();
    scrim.querySelector('#sweep-go').onclick = runSweepFromPanel;
    sweepDom = scrim;
    return scrim;
}
function closeSweepPanel() { if (sweepDom) sweepDom.classList.add('hidden'); }
function openSweepPanel() {
    const cands = sweepCandidates();
    if (!cands.length) { showToast('No swappable widget values found in this workflow', 'error'); return; }
    // Convenience: slot 1 starts on the first candidate with its current value.
    sweepSlots = [
        { candIndex: 0, text: String(cands[0].value) },
        { candIndex: -1, text: '' },
        { candIndex: -1, text: '' },
    ];
    const scrim = ensureSweepDom();
    const body = scrim.querySelector('#sweep-body');
    body.innerHTML = '';
    sweepSlots.forEach((slot, i) => {
        const row = document.createElement('div');
        row.className = 'sw-row';
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', 'Sweep slot ' + (i + 1) + ' widget');
        let opts = '<option value="-1">— slot ' + (i + 1) + ': off —</option>';
        cands.forEach((c, ci) => {
            opts += '<option value="' + ci + '"' + (ci === slot.candIndex ? ' selected' : '') + '>' + esc(c.label) + ' (now: ' + esc(fmtVal(c.value)) + ')</option>';
        });
        sel.innerHTML = opts;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.placeholder = 'Values: 20, 30, 40   or a range: 8-24-4';
        inp.value = slot.text;
        inp.disabled = slot.candIndex < 0;
        const hint = document.createElement('div');
        hint.className = 'sw-hint';
        hint.textContent = 'Comma-separated values, or start-end-step like 8-24-4. Numbers keep their type; seeds stay fixed.';
        sel.onchange = () => {
            slot.candIndex = parseInt(sel.value, 10);
            const c = cands[slot.candIndex];
            slot.text = c ? String(c.value) : '';
            inp.value = slot.text;
            inp.disabled = slot.candIndex < 0;
            renderSweepCount();
        };
        inp.oninput = () => { slot.text = inp.value; renderSweepCount(); };
        row.append(sel, inp, hint);
        body.appendChild(row);
    });
    scrim.classList.remove('hidden');
    renderSweepCount();
}
function renderSweepCount() {
    const scrim = ensureSweepDom();
    const countEl = scrim.querySelector('#sweep-count');
    const go = scrim.querySelector('#sweep-go');
    if (!countEl || !go) return;
    const combos = currentCombos();
    if (combos === null) {
        countEl.textContent = 'Too many combinations (max 64) — narrow the ranges.';
        countEl.classList.add('sw-warn');
        go.disabled = true;
    } else if (!combos.length) {
        countEl.textContent = 'Pick a widget and enter its values';
        countEl.classList.remove('sw-warn');
        go.disabled = true;
    } else {
        countEl.textContent = combos.length + ' pass(es) will run';
        countEl.classList.remove('sw-warn');
        go.disabled = false;
    }
}
async function runSweepFromPanel() {
    const combos = currentCombos();
    if (!combos || !combos.length) return;
    closeSweepPanel();
    const passes = combos.map((c) => ({ label: c.label, prompt: buildWorkflowPrompt({ overrides: c.overrides, randomizeSeed: false }) }));
    showToast('Sweeping ' + passes.length + ' combination(s)…');
    await executePasses(passes, 'Sweep');
}

// --- VALIDATION SPOTLIGHT: when /mini/run rejects the prompt, show WHICH
// node/field failed and jump + flash the offending card. ---
let spotDom = null;
function ensureSpotDom() {
    if (spotDom) return spotDom;
    const scrim = document.createElement('div');
    scrim.className = 'mini-scrim hidden';
    scrim.setAttribute('role', 'presentation');
    scrim.innerHTML = '<div class="mini-sheet" role="dialog" aria-modal="true" aria-label="Validation issues">'
        + '<div class="mini-head"><span class="mini-title" id="spot-title">Run blocked</span>'
        + '<button class="mini-x" id="spot-x" type="button" title="Close" aria-label="Close">✕</button></div>'
        + '<div class="mini-body" id="spot-body"></div></div>';
    document.body.appendChild(scrim);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) closeSpotlight(); });
    scrim.querySelector('#spot-x').onclick = closeSpotlight;
    spotDom = scrim;
    return scrim;
}
function closeSpotlight() { if (spotDom) spotDom.classList.add('hidden'); }
function openSpotlight(errData) {
    const scrim = ensureSpotDom();
    const body = scrim.querySelector('#spot-body');
    const issues = [];
    const ne = (errData && errData.node_errors) || {};
    for (const [nid, info] of Object.entries(ne)) {
        for (const r of (info && info.errors) || []) {
            issues.push({ nid: String(nid), classType: (info && info.class_type) || '', msg: r.message || 'Invalid value', details: r.details || '' });
        }
    }
    if (!issues.length && errData && errData.error) {
        const e = errData.error;
        const ei = e.extra_info || {};
        issues.push({ nid: ei.node_id != null ? String(ei.node_id) : '', classType: ei.class_type || '', msg: e.message || 'Validation failed', details: e.details || '' });
    }
    scrim.querySelector('#spot-title').textContent = 'Run blocked — ' + issues.length + ' issue' + (issues.length === 1 ? '' : 's');
    body.innerHTML = '';
    if (!issues.length) {
        body.innerHTML = '<div class="mini-empty">The server rejected the prompt, but named no node.</div>';
    }
    for (const it of issues) {
        const row = document.createElement('div');
        row.className = 'sp-row';
        const nodeLabel = loadedWorkflow[it.nid] && loadedWorkflow[it.nid]._meta && loadedWorkflow[it.nid]._meta.title
            ? loadedWorkflow[it.nid]._meta.title
            : (it.classType || ('Node #' + it.nid));
        row.innerHTML = '<div class="sp-node">' + (it.nid ? '#' + esc(it.nid) + ' · ' : '') + esc(nodeLabel) + '</div>'
            + '<div class="sp-msg">' + esc(it.msg) + '</div>'
            + (it.details ? '<div class="sp-details">' + esc(String(it.details).slice(0, 300)) + '</div>' : '');
        if (it.nid) {
            const show = document.createElement('button');
            show.type = 'button';
            show.className = 'sp-show';
            show.textContent = 'Show node';
            show.onclick = () => spotlightNode(it.nid);
            row.appendChild(show);
        }
        body.appendChild(row);
    }
    scrim.classList.remove('hidden');
}
function spotlightNode(nid) {
    closeSpotlight();
    const sel = '#controls-container .compact-card[data-id="'
        + (window.CSS && CSS.escape ? CSS.escape(nid) : String(nid).replace(/"/g, '')) + '"]';
    const card = document.querySelector(sel);
    if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.remove('spot-flash');
        void card.offsetWidth;   // restart the animation
        card.classList.add('spot-flash');
        setTimeout(() => card.classList.remove('spot-flash'), 1600);
    } else {
        showToast('Node #' + nid + ' is not on the board', 'error');
    }
}

// Escape closes the topmost new overlay (image-picker handles its own).
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (spotDom && !spotDom.classList.contains('hidden')) { closeSpotlight(); return; }
    if (sweepDom && !sweepDom.classList.contains('hidden')) { closeSweepPanel(); return; }
    if (queueDom && !queueDom.classList.contains('hidden')) { toggleQueuePanel(false); return; }
    if (provDom && !provDom.classList.contains('hidden')) { closeProvenance(); return; }
});

// --- SAFETY CHECK: ONLY RUN INIT ON MAIN PAGE ---
if (document.getElementById('controls-container')) {
    init();
}
