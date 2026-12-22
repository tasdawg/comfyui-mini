# ComfyUI Mini - Agent Instructions

## What this is
Internal ComfyUI custom-node module. Mobile/tablet-friendly web UI for running Comfy workflows. No real "build" or "test" pipeline — it's a Python module loaded by ComfyUI at runtime, serving HTML/JS under `/mini/*`.

## Directory structure
- `__init__.py` — the actual module entry point (all routes, save/load/run logic). This is where to look first.
- `mcp/comfyui-mini-mcp.mjs` — zero-dependency MCP server (stdio JSON-RPC) so an agent can drive the app: `search_nodes` (live `/object_info` catalogue, cached in `%TEMP%`), `get_node` (socket/widget/combo schema), `list_workflows`, `get_workflow`, `make_workflow` (nodes + links → library save in ComfyUI link format), `delete_workflow`. Rides the app's own HTTP routes; auth handled by minting its own otp-auth session cookie (same HMAC scheme, secret read from the local `otp-auth/config.ini` — no auth config change; `COMFY_COOKIE`/`COMFY_BASE_URL` override). Registered in the machine opencode config under `mcpServers.comfyui-mini`.
- `comfyui-mini.py` — stub with empty NODE_CLASS_MAPPINGS / NODE_DISPLAY_NAME_MAPPINGS and a print statement. Not functional on its own; real code lives in `__init__.py`.
- `web/` — frontend:
  - `js/app.js` — the run page. State, diff-based `run()`, live-preview websocket handler, object_info caching, groups, workflow loading/saving. Also pulls the graph structure out of the workflow file (link arrays `inputs.key = [nodeId, slot]`, `_`-meta keys skipped) so cards render in stable topological order (each node after its sources) and elbow wire rails are drawn between cards in a narrow left gutter — one shared lane (parallel verticals stack over each other to keep card width on phones), one solid colour per wire, breathing glow, tap-to-trace flow pulse. Nodes inside groups keep their own card in view (group card is a quick copy above; wires anchor to the node card, falling back to the group card only when the node card is hidden). This is the big one. Also hosts the five mobile-app features: **batch reel** (`startBatch`/`openBatchPicker` multi-select → per-image `/prompt` passes with LoadImage.image swapped + fresh KSampler seed, results strip with keep→favorites/discard, `/history/{pid}` polling), **node peek** (eye button on IMAGE-output cards → throwaway subtree `/prompt` + temp `PreviewImage`, thumb lands on the card via the WS `executed` handler or `/history` fallback), **looks** (per-workflow widget-value presets, header chips, server-side sidecar), **done-ping** (header bell → `Notification` on queue drain, persisted in `localStorage.mini_notify`), and a **persistent run pill** (progress card under the headers for run/peek/batch). `logTerminal` falls back to `console.log` when the terminal panel is absent (it was removed from the run page on purpose — commit 84be4d7).
  - `js/image-picker.js` — shared "pick an image" module used by both the run page (LoadImage cells, standalone + group cards) and the node builder (image/mask widget rows). One entry point `openImageSheet(onPick)` opens a bottom sheet with four options: **paste from clipboard** (`navigator.clipboard.read()` with a paste-zone fallback for denied/unsupported browsers), **upload from device** (file input → `/upload/image` XHR with % progress), **browse input folder** and **browse output folder** (a gallery popup over `/mini/files`, folder chips + breadcrumbs, lazy `/mini/thumb` grid). Tapping a thumbnail opens a lightbox with a filename bar at the bottom and a small **"Pick this image"** overlay pill (not a menu item); output-folder picks are bridged into the input folder via `/mini/bridge_image` first, since LoadImage only resolves input names. Run-page palette (#09090b/#121212/#27272a, blue accent), z-indexes above all other overlays (sheet 120 / popup 130 / lightbox 140), Escape closes topmost layer. Second entry point `openBatchPicker(onPickMany)` reuses the same sheet/popup in **multi-select** mode (tiles toggle a ✓, footer shows count + Clear/Queue) for the run page's batch reel; `openImageSheet(onPick, {options})` also accepts a custom option list.
  - `js/home.js`, `js/automation.js` — page-specific JS.
  - `index.html` — the **run** page (`/mini/run` serves this; only it loads `app.js`).
  - `home.html` — main/home page (workflow picker, links to Run/Gallery).
  - `automation.html` — automation runner (separate `/prompt` flow).
  - `gallery.html` — output/input browser: folder navigation, breadcrumbs, WebP thumbnails, favorites, and "send to workflow".
  - `editor.html` — layout editor.
  - `shared/nodes.html` — mobile node builder: vertical top-to-bottom node cards with a **left socket rail** (small IN labels at card top, OUT labels at card bottom, per user's pick "layout A — elbow rail"); styled with the run page's black/zinc palette (#000 body, #121212 cards, #27272a borders, #09090b bars/sheets, blue accent, zinc-800/60 chips); every socket gets its own theme-compatible hue from a 10-color palette and wires are right-angle elbows stroked with a gradient between their two socket hues; tapping a wire selects it and plays a flowing-dash + pulsing-haze pulse to trace it end-to-end; socket taps **trace** the attached wire by default (no graph change) and the **Remap** toggle in the bar gates the mutating taps (input disconnect / output starts wiring, Escape turns it off); tap-to-wire with type-compatibility highlighting, search-to-add fed by a cached `/object_info` class index, a top search bar that jumps to board nodes or imports catalogue nodes (after importing, a sheet offers to wire each unconnected input from a compatible source on the board), a wiring-banner "List nodes" jump-picker, per-type schema fetches (same `mini_oi_*` localStorage cache as app.js), reorder/rename/delete with undo, save/open via existing `/mini/save_library` + `/mini/get_workflow` + `/mini/list_workflows`, JSON export. Image/mask file pickers on LoadImage-style nodes carry a small pick button opening the shared `js/image-picker.js` sheet (paste / upload / browse input+output; imported via `/mini/js/image-picker.js`). Otherwise self-contained HTML+JS served from the static mount at `/mini/shared/nodes.html` — no routes, no `__init__.py` changes. Linked as "Nodes" in the shared header. Drafts persist in `localStorage` (`mini_nodes_draft_v1`).
  - `shared/header.html`, `shared/footer.html` — shared nav/footer fragments injected into the pages (the header's desktop nav must render; a past bug had a contradictory `md:hidden`/`hidden md:flex` pair that hid it).
  - `workflow.json` + `workflow.meta.json` — **active** workflow being edited. Logic and metadata are split into separate files for clean editing.
  - `layout.json` — UI layout state (node positions, visibility, heights).
  - `fooocus_styles.json` — Fooocus prompt/style presets.
  - `favorites.json` — server-side favorite image filenames (shared across devices).
- `web/workflows/` — library of saved workflows (.json). These are the source-of-truth copies.
- `web/workflows/meta/` — sidecar files for workflow library: `.meta.json` (node titles + `_mini_origin`) and `.groups.json` (group definitions).
- `web/backups/` — timestamped backup copies.
- `web/automations/` — automation queue definitions (filename + connected inputs/outputs per step).
- `web/thumbs/` — generated WebP thumbnails, cached by hash (see `/mini/thumb`).

## How the workflow system works
1. **Active vs library**: The active workflow lives in `web/workflow.json` + `web/workflow.meta.json`. Library copies live in `web/workflows/*.json` with sidecars in `web/workflows/meta/`. Selecting a library workflow (`POST /mini/select_workflow`) overwrites the active files, splitting logic and meta.
2. **Logic vs meta split**: `split_workflow_data()` separates node inputs/class_type (logic) from `_meta` and `MiniGroup` nodes. `_mini_origin` in meta tracks which library file this active workflow came from.
3. **Saving back**: When saving the active workflow with no suffix (`POST /mini/save_workflow`, query suffix=""), it syncs back to the originating library file AND updates its meta sidecar. Saving with a suffix writes only to `web/`.
4. **Groups**: Per-workflow group definitions stored as `{workflow}.groups.json` in META_DIR.

## How running works (the important new part)
The browser never uploads the full workflow per run. Instead:
1. **Baseline snapshot**: at page load `app.js` records `baselineWorkflow` (the graph as loaded from disk).
2. **Diff on Run**: `run()` diffs `loadedWorkflow` against `baselineWorkflow` and sends only changed/new nodes (each sent whole: `class_type` + `inputs`) plus `{file: _mini_origin, client_id}` to `POST /mini/run`.
3. **Server builds the prompt**: `/mini/run` reads the graph from disk (the library file if `file` is given and exists, else the active `web/workflow.json` + meta), applies the node-level diff, persists it back, randomizes KSampler seeds, builds `apiPrompt` (strips `_`-prefixed keys; `MiniGroup`/`Note`/`AppInfo` carry no `class_type`) and `metaWorkflow`, then calls `await execution.validate_prompt(prompt_id, api_prompt, None)` and `ps.prompt_queue.put((number, prompt_id, api_prompt, extra_data, outputs_to_execute, sensitive))` **in-process** (mirrors `server.post_prompt`). Returns `{prompt_id, number}`. No full-workflow upload, so it stays fast over the internet.
4. **Live sampling preview**: ComfyUI emits each sampling step as a **binary** websocket message. The client must NOT advertise `supports_preview_metadata` (it doesn't), so the server sends the legacy `UNENCODED_PREVIEW_IMAGE` frame: an 8-byte header (4-byte event type + 4-byte image-type), then JPEG/PNG bytes. `app.js` slices `e.data.slice(8)` into an `object-contain` `<img id="preview-image">` layered under a translucent `z-10` progress overlay. `clearPreview()` revokes the object URL at run start, on queue completion, and when the final full-res image arrives via `executed`.

## Routes (all prefixed `/mini`)
**Pages:** `/mini`, `/mini/run`, `/mini/gallery`, `/mini/editor`, `/mini/automation`
**Data:** `/mini/workflow.json`, `/mini/layout.json`, `/mini/fooocus_styles.json`
**Workflow CRUD:** `GET /mini/list_workflows`, `GET /mini/get_workflow?filename=` (merges the `.meta.json` sidecar), `POST /mini/select_workflow`, `POST /mini/upload_workflow` (multipart), `POST /mini/delete_workflow`, `POST /mini/save_workflow?suffix=`, `POST /mini/save_library`, `POST /mini/save_backup`
**Groups / layout:** `GET /mini/load_groups`, `POST /mini/save_groups`, `POST /mini/save_layout`
**Automations:** `POST /mini/save_automation`, `GET /mini/list_automations`, `GET /mini/load_automation?filename=`
**Files / images:** `GET /mini/files?type=&path=` → `{path, folders:[{name,count}], images:[{filename,subfolder,type}]}` (folders shallow-scanned for counts, path-traversal-guarded); `GET /mini/thumb?filename=&path=&type=&size=` → cached ≤size WebP; `POST /mini/bridge_image` (output/temp/**input-subfolder** → input root, returns `{filename}`, timestamp-suffix on collision; no-op when the file already sits at the input root). Clients must pass the image's real `subfolder` (from `/mini/files` entries) — staging with an empty subfolder grabs a same-named file at the source root instead ("wrong image" bug, fixed Dec 2026).
**Favorites:** `GET /mini/load_favorites`, `POST /mini/save_favorites`
**Run:** `POST /mini/run` (diff-based, in-process queue)
**Looks / presets:** `GET /mini/load_presets?filename=`, `POST /mini/save_presets` (per-workflow parameter presets, sidecar `web/workflows/presets/<name>.json`)
**Share capture (PWA):** `POST /mini/share_capture` (multipart `image` field → Input folder, then 302 to `/mini/run?image=<name>`)
**PWA assets:** `GET /mini/manifest.webmanifest`, `GET /mini/sw.js` (Service-Worker-Allowed `/`), static `/mini/icons`. The manifest + icons are ALSO served under the auth-exempt `/custom_auth/mini/...` prefix — Chrome fetches `<link rel=manifest>` and its icons WITHOUT cookies and otp-auth's cookie is HttpOnly, so an auth-gated manifest is served as login HTML and fails to parse. Point the manifest/icon URLs at `/custom_auth/mini/...`; keep `/mini/sw.js` on the authed path (the SW script fetch carries cookies).

## Gotchas
- `validate_prompt(prompt_id, prompt, partial_execution_list)` makes the **third argument required** in this ComfyUI build (no default). Calling it with two args raises `TypeError` → caught as a 500. Always pass `None` (no partial execution).
- The CLI default is `--preview-method NoPreviews` (`comfy/cli_args.py`). `/mini/run` must set `extra_data["preview_method"]` (default `"auto"` → Latent2RGB) or KSampler emits no preview bytes and the live preview never appears. The normal web UI gets previews because the frontend sends this in `extra_data`.
- The binary preview is routed to `server.client_id`, which `execute_async` sets from the prompt's `extra_data["client_id"]`. That must equal the websocket's `clientId` query param, or the frame is dropped. `app.js` uses one `clientId` for both.
- Binary preview frame is 8 bytes of header (event + image type) before the JPEG — do not change the `slice(8)` offset unless the ComfyUI protocol changes. If the client ever advertises `supports_preview_metadata`, the server switches to `PREVIEW_IMAGE_WITH_METADATA` instead.
- The module depends on ComfyUI internals: `server`, `folder_paths`, `execution`. It won't run standalone — must be loaded inside a running ComfyUI instance as a custom node.
- `_mini_origin` is the key linking the active workflow back to its library source. If this tag is lost, saves with no suffix and `POST /mini/run` won't sync back to the library file.
- Workflow library filenames with spaces are sanitized in automations but not in workflow names (raw `os.listdir`).
- `web/thumbs/` and `web/favorites.json` are runtime-generated; safe to delete (they rebuild). `web/thumbs/` is keyed by a hash that includes the source `mtime`, so it regenerates when an image changes.

## Testing / verification
No test framework, linter config, or build system exists. The only real "verification" is running ComfyUI and checking the UI works. For a quick syntax gate before pushing:
- Python: `python -m py_compile __init__.py`
- JS: `node --check` (copy `web/js/*.js` to a `.mjs` file first so the module syntax parses).

When modifying `__init__.py`, **ComfyUI must be restarted** — the module (and its routes) only load at startup. Frontend-only changes (JS/HTML) need just a hard refresh (Ctrl+Shift+R / pull-to-refresh). At minimum verify: import doesn't crash startup, routes register, and JSON save/load round-trips without corruption.

## Remote deployment workflow
- **Local edits first**: All code changes are made locally in this workspace (C:\Users\Dwayne\Documents\Programming\comfyui-mini).
- **Commit and push**: After editing, commit changes with descriptive messages and push to origin/main.
- **SSH MCP for remote pull**: Use the `ssh-mcp` tool on folder `J:\ComfyUI-Easy-Install-Windows\ComfyUI-Easy-Install\ComfyUI\custom_nodes\comfyui-mini` to run `git pull origin main` before testing. This ensures ComfyUI loads the latest version of your changes.
- **Restart**: After pulling a change that touched `__init__.py`, restart ComfyUI so the new routes/handlers register.
- **Then test**: Only after the remote pull completes should you use Chrome DevTools MCP to verify the UI works correctly on mobile/desktop viewports.
