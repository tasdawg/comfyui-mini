/* =====================================================================
   image-picker.js — shared "pick an image" flow for the run page and the
   node builder. Single entry point: openImageSheet({ onPick }).

   Four ways to pick (the sheet options):
     1. Paste from clipboard  — navigator.clipboard.read(), with a paste-zone
        fallback (tap it, then Ctrl+V / long-press → Paste) when the API is
        denied or unsupported.
     2. Upload from device    — file input → POST /upload/image (XHR with %).
     3. Browse input folder   — gallery popup over /mini/files?type=input.
     4. Browse output folder  — same over type=output; picking bridges the
        file into the input folder (/mini/bridge_image) first, because
        LoadImage only resolves names from there.

   In the popup, tapping a thumbnail opens a lightbox: a filename bar at the
   bottom and a small "PICK THIS IMAGE" pill floating over the image (an
   overlay button, deliberately not a menu item).

   Themed with the run-page palette (#000/#09090b/#121212/#27272a, blue
   accent). DOM is built lazily and injected once. Z-indexes sit above every
   other overlay on both pages: sheet 120, popup 130, lightbox 140.
   ===================================================================== */

const CSS = `
.imgk-hidden { display: none !important; }

/* ---- bottom sheet (4 options) ---- */
.imgk-scrim { position: fixed; inset: 0; z-index: 120; background: rgba(0,0,0,.72); backdrop-filter: blur(2px); display: flex; align-items: flex-end; justify-content: center; }
.imgk-sheet { width: 100%; max-width: 480px; background: #09090b; border: 1px solid #27272a; border-bottom: none; border-radius: 14px 14px 0 0; padding: 8px 12px calc(12px + env(safe-area-inset-bottom, 0px)); box-shadow: 0 -8px 30px rgba(0,0,0,.55); }
.imgk-grip { width: 36px; height: 4px; border-radius: 2px; background: #3f3f46; margin: 2px auto 8px; }
.imgk-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px 8px; }
.imgk-head .imgk-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #d4d4d8; }
.imgk-x { background: none; border: none; color: #71717a; cursor: pointer; padding: 4px; line-height: 0; border-radius: 6px; }
.imgk-x:hover { color: #fff; }
.imgk-status { font-size: 10px; color: #a1a1aa; padding: 0 4px 8px; }
.imgk-status.imgk-err { color: #f87171; }
.imgk-opt { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: #121212; border: 1px solid #27272a; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; color: #e4e4e7; cursor: pointer; font: inherit; }
.imgk-opt:hover { border-color: #3f3f46; background: #18181b; }
.imgk-opt:active { transform: scale(.99); }
.imgk-opt svg { width: 18px; height: 18px; color: #60a5fa; flex-shrink: 0; }
.imgk-opt .imgk-opt-t { font-size: 11px; font-weight: 700; }
.imgk-opt .imgk-opt-s { display: block; font-size: 9px; color: #71717a; font-weight: 400; margin-top: 1px; }
.imgk-paste-zone { width: 100%; min-height: 52px; background: #09090b; border: 1px dashed #3f3f46; border-radius: 10px; color: #a1a1aa; font-size: 10px; padding: 8px 10px; resize: none; margin-bottom: 8px; font-family: inherit; }
.imgk-paste-zone:focus { border-color: #3b82f6; outline: none; }
.imgk-share-hint { font-size: 10px; color: #71717a; line-height: 1.5; margin: 0 0 8px; }

/* ---- gallery popup ---- */
.imgk-pop { position: fixed; inset: 0; z-index: 130; background: rgba(0,0,0,.8); backdrop-filter: blur(2px); display: flex; padding: 8px; }
.imgk-pop-panel { flex: 1; min-width: 0; display: flex; flex-direction: column; background: #09090b; border: 1px solid #27272a; border-radius: 12px; overflow: hidden; }
.imgk-pop-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid #27272a; flex-shrink: 0; }
.imgk-pop-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #d4d4d8; flex-shrink: 0; }
.imgk-crumbs { display: flex; align-items: center; gap: 4px; overflow-x: auto; flex: 1; min-width: 0; scrollbar-width: none; }
.imgk-crumbs::-webkit-scrollbar { display: none; }
.imgk-crumb { background: rgba(39,39,42,.6); border: none; color: #a1a1aa; font-size: 9px; font-weight: 700; border-radius: 4px; padding: 3px 7px; cursor: pointer; white-space: nowrap; }
.imgk-crumb:hover { color: #fff; }
.imgk-crumb.imgk-cur { color: #60a5fa; }
.imgk-folders { display: flex; gap: 4px; overflow-x: auto; padding: 6px 10px 0; flex-shrink: 0; scrollbar-width: none; }
.imgk-folders::-webkit-scrollbar { display: none; }
.imgk-folder { display: inline-flex; align-items: center; gap: 4px; background: #121212; border: 1px solid #27272a; color: #a1a1aa; font-size: 9px; font-weight: 600; border-radius: 6px; padding: 4px 8px; cursor: pointer; white-space: nowrap; }
.imgk-folder:hover { border-color: #3f3f46; color: #e4e4e7; }
.imgk-folder .imgk-count { color: #52525b; }
.imgk-pop-body { flex: 1; overflow-y: auto; padding: 8px 10px calc(10px + env(safe-area-inset-bottom, 0px)); }
.imgk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px; }
.imgk-tile { position: relative; aspect-ratio: 1; background: #121212; border: 1px solid #27272a; border-radius: 8px; overflow: hidden; cursor: pointer; padding: 0; display: block; }
.imgk-tile:hover { border-color: #3f3f46; }
.imgk-tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
.imgk-pop-note { text-align: center; color: #71717a; font-size: 10px; padding: 24px 8px; text-transform: uppercase; letter-spacing: .08em; }
.imgk-more { display: block; width: 100%; margin-top: 8px; background: #121212; border: 1px solid #27272a; border-radius: 8px; color: #a1a1aa; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; padding: 9px; cursor: pointer; }
.imgk-more:hover { border-color: #3f3f46; color: #e4e4e7; }

/* ---- multi-select (batch) mode ---- */
.imgk-tile.imgk-sel { border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59,130,246,.45); }
.imgk-tile.imgk-sel::after { content: '✓'; position: absolute; top: 4px; right: 4px; width: 18px; height: 18px; background: #3b82f6; color: #fff; border-radius: 999px; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.imgk-pop-foot { flex-shrink: 0; display: flex; align-items: center; gap: 8px; padding: 8px 10px calc(8px + env(safe-area-inset-bottom, 0px)); border-top: 1px solid #27272a; background: rgba(9,9,11,.95); }
.imgk-pop-count { font-size: 10px; color: #a1a1aa; flex: 1; }
.imgk-queue { background: #3b82f6; color: #fff; border: none; border-radius: 8px; padding: 8px 14px; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; cursor: pointer; }
.imgk-queue:hover { background: #2563eb; }
.imgk-clear { background: #121212; color: #a1a1aa; border: 1px solid #27272a; border-radius: 8px; padding: 8px 10px; font-size: 10px; font-weight: 700; text-transform: uppercase; cursor: pointer; }
.imgk-clear:hover { color: #e4e4e7; border-color: #3f3f46; }

/* ---- lightbox with the PICK THIS IMAGE overlay pill ---- */
.imgk-lb { position: fixed; inset: 0; z-index: 140; background: rgba(0,0,0,.92); display: flex; flex-direction: column; }
.imgk-lb-stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 12px; position: relative; }
.imgk-lb-img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; }
.imgk-lb-x { position: absolute; top: 10px; right: 10px; z-index: 3; background: rgba(9,9,11,.85); border: 1px solid #27272a; }
.imgk-lb-bar { flex-shrink: 0; display: flex; align-items: center; justify-content: center; padding: 8px 12px calc(8px + env(safe-area-inset-bottom, 0px)); background: rgba(9,9,11,.95); border-top: 1px solid #27272a; font-size: 10px; color: #a1a1aa; }
.imgk-lb-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 80vw; }
.imgk-lb-name.imgk-err { color: #f87171; }
.imgk-lb-pick { position: absolute; left: 50%; transform: translateX(-50%); bottom: 52px; z-index: 2; display: inline-flex; align-items: center; gap: 6px; background: #3b82f6; color: #fff; border: none; border-radius: 999px; padding: 8px 16px; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .08em; cursor: pointer; box-shadow: 0 4px 16px rgba(59,130,246,.45); }
.imgk-lb-pick:hover { background: #2563eb; }
.imgk-lb-pick:disabled { opacity: .65; cursor: default; }
`;

const ICON = {
    paste: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>',
    camera: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h1.2a2 2 0 001.4-.6l1.2-1.2a2 2 0 011.4-.6h3.6a2 2 0 011.4.6l1.2 1.2a2 2 0 001.4.6H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"/></svg>',
    upload: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>',
    folder: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>',
    x: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>',
    check: '<svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>',
};

// ---- one-time DOM ----
let dom = null;
let styleReady = false;

function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
}

function ensureDom() {
    if (dom) return dom;
    if (!styleReady) {
        const s = el('style');
        s.id = 'imgk-style';
        s.textContent = CSS;
        document.head.appendChild(s);
        styleReady = true;
    }

    // --- sheet ---
    const scrim = el('div', 'imgk-scrim imgk-hidden');
    scrim.setAttribute('role', 'presentation');
    const sheet = el('div', 'imgk-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', 'Choose image');
    sheet.appendChild(el('div', 'imgk-grip'));
    const head = el('div', 'imgk-head');
    head.appendChild(el('span', 'imgk-title', 'Choose image'));
    const xBtn = el('button', 'imgk-x', ICON.x);
    xBtn.type = 'button';
    xBtn.title = 'Close';
    head.appendChild(xBtn);
    sheet.appendChild(head);
    const status = el('div', 'imgk-status imgk-hidden');
    sheet.appendChild(status);

    // Option buttons are rebuilt per open (setOptions) so callers can pass
    // their own list (e.g. the batch picker's two browse options).
    const opts = el('div');
    sheet.appendChild(opts);

    const pasteZone = el('textarea', 'imgk-paste-zone imgk-hidden');
    pasteZone.setAttribute('aria-label', 'Paste zone — tap here then paste');
    // Genuinely editable: Android only delivers paste events to editable,
    // focused elements — a readonly box silently drops them.
    pasteZone.rows = 2;
    pasteZone.placeholder = 'Tap here, then paste (Ctrl+V / long-press → Paste)';
    sheet.appendChild(pasteZone);

    const shareHint = el('div', 'imgk-share-hint imgk-hidden');
    shareHint.textContent = 'Tip: from any app tap Share → "ComfyUI Mini" to send an image straight into a run.';
    sheet.appendChild(shareHint);

    scrim.appendChild(sheet);
    document.body.appendChild(scrim);

    // --- gallery popup ---
    const pop = el('div', 'imgk-pop imgk-hidden');
    const popPanel = el('div', 'imgk-pop-panel');
    popPanel.setAttribute('role', 'dialog');
    popPanel.setAttribute('aria-modal', 'true');
    const popHead = el('div', 'imgk-pop-head');
    const popTitle = el('span', 'imgk-pop-title', 'Browse');
    const crumbs = el('div', 'imgk-crumbs');
    const popX = el('button', 'imgk-x', ICON.x);
    popX.type = 'button';
    popX.title = 'Close';
    popHead.append(popTitle, crumbs, popX);
    popPanel.appendChild(popHead);
    const folders = el('div', 'imgk-folders imgk-hidden');
    popPanel.appendChild(folders);
    const popBody = el('div', 'imgk-pop-body');
    popPanel.appendChild(popBody);
    // multi-select (batch) footer: count + clear + queue
    const foot = el('div', 'imgk-pop-foot imgk-hidden');
    const popCount = el('span', 'imgk-pop-count', '');
    const clearBtn = el('button', 'imgk-clear', 'Clear');
    const queueBtn = el('button', 'imgk-queue', 'Queue');
    clearBtn.type = 'button';
    queueBtn.type = 'button';
    foot.append(popCount, clearBtn, queueBtn);
    popPanel.appendChild(foot);
    pop.appendChild(popPanel);
    document.body.appendChild(pop);

    // --- lightbox ---
    const lb = el('div', 'imgk-lb imgk-hidden');
    const stage = el('div', 'imgk-lb-stage');
    const lbImg = el('img', 'imgk-lb-img');
    lbImg.alt = '';
    const lbX = el('button', 'imgk-x imgk-lb-x', ICON.x);
    lbX.type = 'button';
    lbX.title = 'Close';
    const pickBtn = el('button', 'imgk-lb-pick', ICON.check + '<span>Pick this image</span>');
    pickBtn.type = 'button';
    stage.append(lbImg, lbX, pickBtn);
    const bar = el('div', 'imgk-lb-bar');
    const lbName = el('span', 'imgk-lb-name', '');
    bar.appendChild(lbName);
    lb.append(stage, bar);
    document.body.appendChild(lb);

    dom = { scrim, sheet, status, opts, pasteZone, shareHint, xBtn, pop, popTitle, crumbs, popX, folders, popBody, foot, popCount, clearBtn, queueBtn, lb, lbImg, lbX, pickBtn, lbName };
    wireStaticEvents();
    // The share target only exists once a service worker is registered (i.e.
    // the page is served from a secure origin) — hint at it only then.
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then((r) => {
            if (r && dom.shareHint) dom.shareHint.classList.remove('imgk-hidden');
        }).catch(() => { /* no SW support — hint stays hidden */ });
    }
    return dom;
}

// ---- sheet option lists ----
const DEFAULT_OPTIONS = [
    { icon: ICON.paste, title: 'Paste from clipboard', sub: 'Use the image currently on your clipboard', act: 'paste' },
    { icon: ICON.camera, title: 'Take a photo', sub: 'Open the camera (phones) or file picker', act: 'camera' },
    { icon: ICON.upload, title: 'Upload from device', sub: 'Choose a photo or image file', act: 'upload' },
    { icon: ICON.folder, title: 'Browse input folder', sub: 'Images already uploaded to ComfyUI', act: 'browse-input' },
    { icon: ICON.folder, title: 'Browse output folder', sub: 'Generated images (copied to input when picked)', act: 'browse-output' },
];
let currentOptions = DEFAULT_OPTIONS;
let currentOnPickMany = null;

function setOptions(list) {
    const d = ensureDom();
    d.opts.innerHTML = '';
    for (const def of list) {
        const b = el('button', 'imgk-opt', def.icon + '<span class="imgk-opt-t">' + def.title + '<span class="imgk-opt-s">' + def.sub + '</span></span>');
        b.type = 'button';
        b.dataset.act = def.act;
        d.opts.appendChild(b);
    }
}

// ---- state ----
let currentOnPick = null;      // (filename, meta) => void
let currentMeta = { source: '' };
let popState = { type: 'input', path: '', multi: false };
let popImages = [];            // images of the current listing (tile index -> img)
let popSelected = new Map();   // selKey -> {filename, type, path, subfolder} in multi mode
// Selections survive folder navigation, so the key includes the folder: the
// same basename in two folders must stay two distinct selections.
function selKey(img) { return (img.path !== undefined ? img.path : popState.path || '') + '::' + img.filename; }
let lbState = { img: null, busy: false };
let prevFocus = null;
let pasteListener = null;

function anyOpen() {
    if (!dom) return false;
    return !dom.lb.classList.contains('imgk-hidden') || !dom.pop.classList.contains('imgk-hidden') || !dom.scrim.classList.contains('imgk-hidden');
}

function wireStaticEvents() {
    const d = dom;
    d.xBtn.addEventListener('click', closeSheet);
    d.scrim.addEventListener('click', (e) => { if (e.target === d.scrim) closeSheet(); });
    d.opts.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-act]');
        if (!b) return;
        const act = b.dataset.act;
        const def = currentOptions.find((o) => o.act === act);
        if (def && typeof def.run === 'function') { def.run(); return; }
        if (act === 'paste') doPaste();
        else if (act === 'camera') doCameraClick();
        else if (act === 'upload') doUploadClick();
        else if (act === 'browse-input') openBrowse('input');
        else if (act === 'browse-output') openBrowse('output');
        else if (act === 'browse-input-multi') openBrowse('input', true);
        else if (act === 'browse-output-multi') openBrowse('output', true);
    });
    d.clearBtn.addEventListener('click', () => {
        popSelected.clear();
        syncMultiTiles();
        updatePopFoot();
    });
    d.queueBtn.addEventListener('click', () => {
        if (!popState.multi || !popSelected.size) return;
        const list = [...popSelected.values()];
        const cb = currentOnPickMany;
        closePopup();
        closeSheet();
        if (cb) cb(list);
    });
    d.popX.addEventListener('click', closePopup);
    d.lbX.addEventListener('click', closeLightbox);
    d.pickBtn.addEventListener('click', onPickTap);
    // Escape closes the topmost layer.
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !anyOpen()) return;
        if (!d.lb.classList.contains('imgk-hidden')) closeLightbox();
        else if (!d.pop.classList.contains('imgk-hidden')) closePopup();
        else closeSheet();
    });
}

// ---- sheet ----
function setStatus(msg, isErr) {
    dom.status.textContent = msg || '';
    dom.status.classList.toggle('imgk-hidden', !msg);
    dom.status.classList.toggle('imgk-err', !!isErr);
}

function showPasteFallback() {
    dom.pasteZone.classList.remove('imgk-hidden');
    setTimeout(() => { dom.pasteZone.focus(); dom.pasteZone.select(); }, 30);
}

export function openImageSheet(onPick, cfg) {
    const d = ensureDom();
    cfg = cfg || {};
    currentOnPick = typeof onPick === 'function' ? onPick : null;
    currentOnPickMany = typeof cfg.onPickMany === 'function' ? cfg.onPickMany : null;
    currentOptions = Array.isArray(cfg.options) && cfg.options.length ? cfg.options : DEFAULT_OPTIONS;
    setOptions(currentOptions);
    currentMeta = { source: '' };
    prevFocus = document.activeElement;
    setStatus('');
    d.pasteZone.classList.add('imgk-hidden');
    d.scrim.classList.remove('imgk-hidden');
    // Catch Ctrl+V / long-press paste anywhere while the sheet is open.
    if (!pasteListener) {
        pasteListener = (e) => {
            if (dom.scrim.classList.contains('imgk-hidden')) return;
            const items = [...((e.clipboardData && e.clipboardData.items) || [])];
            const item = items.find((i) => i.type && i.type.startsWith('image/'));
            let blob = item ? item.getAsFile() : null;
            // Some platforms surface pasted images as files rather than items.
            if (!blob && e.clipboardData && e.clipboardData.files) {
                blob = [...e.clipboardData.files].find((f) => f.type && f.type.startsWith('image/')) || null;
            }
            if (!blob) return;
            e.preventDefault();
            uploadBlob(blob, (item && item.name) || blob.name || 'clipboard.png', 'paste');
        };
        document.addEventListener('paste', pasteListener);
    }
}

function closeSheet() {
    if (!dom) return;
    dom.scrim.classList.add('imgk-hidden');
    if (pasteListener) { document.removeEventListener('paste', pasteListener); pasteListener = null; }
    if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (e) { /* detached */ } }
    prevFocus = null;
}

// ---- paste ----
async function doPaste() {
    // navigator.clipboard only exists in secure contexts (https / localhost).
    // Over plain http on the LAN there is no clipboard API at all — say so
    // instead of failing with a confusing "no image on the clipboard".
    if (!window.isSecureContext || !(navigator.clipboard && navigator.clipboard.read)) {
        setStatus('Clipboard read needs a secure origin (https:// or localhost). Open the app over its tailscale https address, or use Upload / Camera / Browse below.', true);
        showPasteFallback();
        return;
    }
    setStatus('Reading clipboard…');
    let blob = null;
    let denied = false;
    try {
        // Some environments never settle the read promise — race it so the
        // fallback zone always appears in time. The window is long because a
        // permission prompt on phones needs a human to answer it.
        const timeout = new Promise((r) => setTimeout(() => r(null), 8000));
        const items = await Promise.race([navigator.clipboard.read(), timeout]);
        if (Array.isArray(items)) {
            for (const item of items) {
                const t = (item.types || []).find((ty) => ty.startsWith('image/'));
                if (t) { blob = await item.getType(t); break; }
            }
        }
    } catch (e) { denied = (e && e.name) === 'NotAllowedError'; blob = null; }
    if (blob) { uploadBlob(blob, 'clipboard.png', 'paste'); return; }
    setStatus(denied
        ? 'Chrome blocked the clipboard read — tap "Paste from clipboard" again and allow the permission prompt.'
        : 'No image on the clipboard (or access denied). Use the paste zone below: tap it, then Ctrl+V / long-press → Paste.', true);
    showPasteFallback();
}

// ---- upload ----
// Camera capture: the `capture` attribute makes phones open the camera
// directly; desktops ignore it and fall back to a normal file picker.
function doCameraClick() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.setAttribute('capture', 'environment');
    inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (f) uploadBlob(f, f.name || ('camera-' + Date.now() + '.jpg'), 'camera');
    };
    inp.click();
}

function doUploadClick() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (f) uploadBlob(f, f.name, 'upload');
    };
    inp.click();
}

function uploadBlob(blob, name, source) {
    setStatus('Uploading ' + name + '… 0%');
    const file = blob instanceof File ? blob : new File([blob], name, { type: blob.type || 'image/png' });
    const fd = new FormData();
    fd.append('image', file);
    fd.append('overwrite', 'true');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/upload/image', true);
    xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) setStatus('Uploading ' + name + '… ' + Math.round((ev.loaded / ev.total) * 100) + '%');
    };
    xhr.onload = () => {
        if (xhr.status === 200) {
            let filename = '';
            try { filename = JSON.parse(xhr.responseText).name || ''; } catch (e) { /* fall through */ }
            if (!filename) { setStatus('Upload failed: unexpected server response.', true); return; }
            closeSheet();
            if (currentOnPick) currentOnPick(filename, { source: source || 'upload' });
        } else {
            setStatus('Upload failed (HTTP ' + xhr.status + ').', true);
        }
    };
    xhr.onerror = () => setStatus('Upload failed: network error.', true);
    xhr.send(fd);
}

// ---- gallery popup ----
function openBrowse(type, multi) {
    const d = ensureDom();
    popState = { type, path: '', multi: !!multi };
    popImages = [];
    popSelected.clear();
    d.popTitle.textContent = (type === 'input' ? 'Browse — Input' : 'Browse — Output') + (multi ? ' — select many' : '');
    d.foot.classList.toggle('imgk-hidden', !multi);
    d.pop.classList.remove('imgk-hidden');
    loadListing();
}

function closePopup() {
    if (!dom) return;
    dom.pop.classList.add('imgk-hidden');
    dom.popBody.innerHTML = '';
    dom.folders.innerHTML = '';
    dom.folders.classList.add('imgk-hidden');
    dom.crumbs.innerHTML = '';
    dom.foot.classList.add('imgk-hidden');
    popState.multi = false;
    popSelected.clear();
    popImages = [];
}

// ---- multi-select helpers ----
function syncMultiTiles() {
    if (!dom) return;
    dom.popBody.querySelectorAll('.imgk-tile').forEach((t) => {
        const img = t.__img;
        if (img) t.classList.toggle('imgk-sel', popSelected.has(selKey(img)));
    });
}
function updatePopFoot() {
    if (!dom) return;
    dom.popCount.textContent = popSelected.size + ' selected';
    dom.queueBtn.textContent = 'Queue ' + popSelected.size;
    dom.queueBtn.disabled = popSelected.size === 0;
    dom.queueBtn.style.opacity = popSelected.size === 0 ? '.5' : '1';
}

async function loadListing() {
    const d = ensureDom();
    d.popBody.innerHTML = '<div class="imgk-pop-note">Loading…</div>';
    try {
        const res = await fetch('/mini/files?type=' + popState.type + '&path=' + encodeURIComponent(popState.path));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        popImages = Array.isArray(data.images) ? data.images : [];
        // selections made in other folders survive navigation
        renderCrumbs(data.path || popState.path);
        renderFolders(Array.isArray(data.folders) ? data.folders : []);
        renderGrid(popImages);
        if (popState.multi) { syncMultiTiles(); updatePopFoot(); }
    } catch (e) {
        d.popBody.innerHTML = '<div class="imgk-pop-note">Could not load this folder</div>';
    }
}

function renderCrumbs(path) {
    const d = ensureDom();
    d.crumbs.innerHTML = '';
    const segs = path ? path.split('/').filter(Boolean) : [];
    const mk = (label, target, cur) => {
        const b = el('button', 'imgk-crumb' + (cur ? ' imgk-cur' : ''), label);
        b.type = 'button';
        b.onclick = () => { popState.path = target; loadListing(); };
        d.crumbs.appendChild(b);
    };
    mk(popState.type.toUpperCase(), '', segs.length === 0);
    let acc = '';
    segs.forEach((s, i) => {
        acc += (acc ? '/' : '') + s;
        const target = acc;
        mk(s, target, i === segs.length - 1);
    });
}

function renderFolders(folders) {
    const d = ensureDom();
    d.folders.innerHTML = '';
    d.folders.classList.toggle('imgk-hidden', folders.length === 0);
    for (const f of folders) {
        const b = el('button', 'imgk-folder', '<span>' + escapeHtml(f.name) + '</span><span class="imgk-count">' + (f.count || 0) + '</span>');
        b.type = 'button';
        b.onclick = () => {
            popState.path = popState.path ? popState.path + '/' + f.name : f.name;
            loadListing();
        };
        d.folders.appendChild(b);
    }
}

function renderGrid(images) {
    const d = ensureDom();
    d.popBody.innerHTML = '';
    if (!images.length) {
        d.popBody.innerHTML = '<div class="imgk-pop-note">No images in this folder</div>';
        return;
    }
    // Big folders (thousands of outputs) stay scrollable: render in pages.
    const PAGE = 120;
    let shown = 0;
    const grid = el('div', 'imgk-grid');
    const addBatch = () => {
        const slice = images.slice(shown, shown + PAGE);
        shown += slice.length;
        for (const img of slice) {
            const tile = el('button', 'imgk-tile');
            tile.type = 'button';
            tile.title = img.filename;
            tile.__img = img;
            const im = new Image();
            im.loading = 'lazy';
            im.decoding = 'async';
            im.alt = img.filename;
            im.src = '/mini/thumb?filename=' + encodeURIComponent(img.filename) + '&path=' + encodeURIComponent(popState.path) + '&type=' + popState.type + '&size=240';
            tile.appendChild(im);
            if (popState.multi) {
                tile.classList.toggle('imgk-sel', popSelected.has(selKey(img)));
                tile.setAttribute('aria-pressed', popSelected.has(selKey(img)) ? 'true' : 'false');
                tile.onclick = () => {
                    const k = selKey(img);
                    if (popSelected.has(k)) popSelected.delete(k);
                    // Remember WHERE the file lives: the same basename can exist
                    // in several folders, and staging (bridge) needs the subfolder.
                    else popSelected.set(k, { filename: img.filename, type: popState.type, path: popState.path, subfolder: img.subfolder || popState.path || '' });
                    tile.classList.toggle('imgk-sel', popSelected.has(k));
                    tile.setAttribute('aria-pressed', popSelected.has(k) ? 'true' : 'false');
                    updatePopFoot();
                };
            } else {
                tile.onclick = () => openLightbox(img);
            }
            grid.appendChild(tile);
        }
    };
    addBatch();
    d.popBody.appendChild(grid);
    if (shown < images.length) {
        const more = el('button', 'imgk-more', 'Load more (' + (images.length - shown) + ' left)');
        more.type = 'button';
        more.onclick = () => {
            addBatch();
            if (shown >= images.length) more.remove();
            else more.textContent = 'Load more (' + (images.length - shown) + ' left)';
        };
        d.popBody.appendChild(more);
    }
}

// ---- lightbox ----
function openLightbox(img) {
    const d = ensureDom();
    lbState = { img, busy: false };
    const sub = img.subfolder || popState.path || '';
    d.lbImg.src = '/view?filename=' + encodeURIComponent(img.filename) + '&subfolder=' + encodeURIComponent(sub) + '&type=' + popState.type + '&t=' + Date.now();
    d.lbName.textContent = img.filename;
    d.lbName.classList.remove('imgk-err');
    d.pickBtn.disabled = false;
    d.pickBtn.innerHTML = ICON.check + '<span>Pick this image</span>';
    d.lb.classList.remove('imgk-hidden');
}

function closeLightbox() {
    if (!dom) return;
    dom.lb.classList.add('imgk-hidden');
    dom.lbImg.src = '';
    lbState = { img: null, busy: false };
}

async function onPickTap() {
    if (!dom || !lbState.img || lbState.busy) return;
    const img = lbState.img;
    const sub = img.subfolder || popState.path || '';
    if (popState.type === 'input' && !sub) {
        // Already at the input root — LoadImage resolves it directly.
        finishPick(img.filename, { source: 'input' });
        return;
    }
    // Subfolder input pick, or any output/temp pick: stage it into the input
    // ROOT first (with its real subfolder) so LoadImage can resolve the name.
    lbState.busy = true;
    dom.pickBtn.disabled = true;
    dom.pickBtn.innerHTML = '<span>Copying to input…</span>';
    try {
        const res = await fetch('/mini/bridge_image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: img.filename, subfolder: sub, type: popState.type }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.filename) throw new Error(data.error || ('HTTP ' + res.status));
        finishPick(data.filename, { source: popState.type, original: img.filename });
    } catch (e) {
        lbState.busy = false;
        dom.pickBtn.disabled = false;
        dom.pickBtn.innerHTML = ICON.check + '<span>Retry — copy failed</span>';
        dom.lbName.textContent = 'Copy to input failed: ' + (e.message || 'unknown error');
        dom.lbName.classList.add('imgk-err');
    }
}

function finishPick(filename, meta) {
    const cb = currentOnPick;
    closeLightbox();
    closePopup();
    closeSheet();
    if (cb) cb(filename, meta || { source: '' });
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- batch picker: two browse options, multi-select gallery, list back ----
export function openBatchPicker(onPickMany) {
    openImageSheet(null, {
        onPickMany,
        options: [
            { icon: ICON.folder, title: 'Batch from input folder', sub: 'Select many uploaded images', act: 'browse-input-multi' },
            { icon: ICON.folder, title: 'Batch from output folder', sub: 'Select many generated images (bridged to input)', act: 'browse-output-multi' },
        ],
    });
}