#!/usr/bin/env node
/* =====================================================================
   comfyui-mini MCP server — lets an agent drive this app the way the
   phone UI does: search the installed ComfyUI node catalogue, read node
   schemas, and build/save workflows in the comfyui-mini library.

   Transport: MCP over stdio (line-delimited JSON-RPC 2.0). Zero deps.

   Auth: ComfyUI here sits behind the otp-auth middleware (every route
   except /custom_auth/ needs a signed session cookie). This server mints
   its own session cookie with the SAME algorithm otp-auth uses, reading
   the secret from the local otp-auth config.ini on this machine. Nothing
   in the auth config is changed. Override with COMFY_COOKIE to inject a
   cookie from elsewhere, COMFY_BASE_URL to point at another server.

   Everything goes through the app's own HTTP routes (/object_info,
   /mini/*), so formats stay single-sourced in the app code.
   ===================================================================== */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');                 // comfyui-mini
const BASE = process.env.COMFY_BASE_URL || 'http://127.0.0.1:8188';
const OI_CACHE = path.join(os.tmpdir(), 'comfyui-mini-mcp-objectinfo.json');
const OI_TTL_MS = 60 * 60 * 1000;

// ---- otp-auth config (cookie name + session secret) ----
function readAuthConfig() {
    const cfgPath = path.join(APP_DIR, '..', 'otp-auth', 'config.ini');
    const txt = fs.readFileSync(cfgPath, 'utf8');
    const cfg = { cookie_name: 'ComfyUI_Auth', session_secret: '', max_age_days: 30 };
    for (const line of txt.split(/\r?\n/)) {
        const m = line.match(/^\s*([a-z_]+)\s*=\s*(.*)$/i);
        if (!m) continue;
        const k = m[1].toLowerCase(), v = m[2].trim();
        if (k === 'cookie_name') cfg.cookie_name = v;
        else if (k === 'session_secret') cfg.session_secret = v;
        else if (k === 'session_max_age_days') cfg.max_age_days = parseInt(v, 10) || 30;
    }
    return cfg;
}

let cookieCache = { token: null, issuedAt: 0 };
function sessionCookie() {
    if (process.env.COMFY_COOKIE) return process.env.COMFY_COOKIE;
    const cfg = readAuthConfig();
    if (!cfg.session_secret) throw new Error('otp-auth config.ini has no session_secret');
    const now = Math.floor(Date.now() / 1000);
    // mint a fresh token at most every 12h so long-lived servers stay valid
    if (cookieCache.token && now - cookieCache.issuedAt < 12 * 3600) return `${cfg.cookie_name}=${cookieCache.token}`;
    const issuedAt = now;
    const nonce = crypto.randomBytes(18).toString('base64url');
    const payload = `${issuedAt}.${nonce}`;
    const sig = crypto.createHmac('sha256', cfg.session_secret).update(payload).digest('hex');
    cookieCache = { token: `${payload}.${sig}`, issuedAt };
    return `${cfg.cookie_name}=${cookieCache.token}`;
}

async function api(route, opts = {}) {
    const url = route.startsWith('http') ? route : BASE + route;
    const res = await fetch(url, {
        method: opts.method || 'GET',
        headers: { 'Cookie': sessionCookie(), 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    // otp-auth answers unauthorized requests with its login page (HTTP 200!)
    if (text.trimStart().startsWith('<!DOCTYPE html>') && /otp/i.test(text)) {
        throw new Error('otp-auth rejected the request (login page returned). The minted session cookie is not being accepted — check otp-auth config.ini.');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${route}: ${text.slice(0, 300)}`);
    try { return JSON.parse(text); } catch { return text; }
}

// ---- object_info catalogue cache (the search index) ----
let oiCache = { t: 0, v: null };
async function objectInfoIndex() {
    if (oiCache.v && Date.now() - oiCache.t < OI_TTL_MS) return oiCache.v;
    try {
        const cached = JSON.parse(fs.readFileSync(OI_CACHE, 'utf8'));
        if (cached && cached.v && Date.now() - cached.t < OI_TTL_MS) { oiCache = cached; return cached.v; }
    } catch { /* stale/corrupt cache — refetch */ }
    const full = await api('/object_info');
    oiCache = { t: Date.now(), v: full };
    try { fs.writeFileSync(OI_CACHE, JSON.stringify(oiCache)); } catch { /* quota — fine */ }
    return full;
}

// ---- spec classification (same rules the node builder uses) ----
const WIDGET_TYPES = new Set(['INT', 'FLOAT', 'BOOLEAN', 'STRING']);
const COMMON_TYPES = new Set(['IMAGE', 'MASK', 'LATENT', 'MODEL', 'DIFFUSION_MODEL', 'CLIP', 'VAE', 'CONDITIONING', 'CONTROL_NET', 'STYLE_MODEL', 'UPSCALE_MODEL', 'SIGMAS', 'SAM_MODEL', 'GLIGEN', 'ATTENTION', 'TRACKER', 'NOISE', 'SEED', 'STYLE', 'BOXMASK', 'SEGMENTATION_MASK', 'TADVANCE', 'PHOTOMAKER', 'HAND_REFINER_MODEL', 'LATENT_NORMALIZE', 'DEPTH', 'MOTION_VECTOR', 'OPTICAL_FLOW', 'POINTS', 'KEYPOINT', 'SAMPLER', 'GUIDER', 'TOM', 'STEP_HOLDER', 'AUDIO', 'VIDEO', 'WEBP', '3D', 'POINT', 'INT', 'FLOAT', 'BOOLEAN', 'STRING']);
const wtypeName = (t) => { const w = String(t).toLowerCase(); return w === 'boolean' ? 'bool' : w; };
function classifySpec(spec) {
    if (typeof spec === 'string') {
        const up = spec.toUpperCase();
        return WIDGET_TYPES.has(up) ? { kind: 'widget', wtype: wtypeName(spec) } : { kind: 'socket', type: spec };
    }
    if (!Array.isArray(spec) || spec.length === 0) return { kind: 'socket', type: '*' };
    if (Array.isArray(spec[0])) return { kind: 'combo', choices: spec[0] };
    const first = spec[0];
    const extras = asObj(spec[spec.length - 1]);
    if (typeof first === 'string' && (COMMON_TYPES.has(first.toUpperCase()) || (spec.length === 2 && typeof spec[1] === 'object' && !Array.isArray(spec[1])))) {
        const t = first.toUpperCase();
        return WIDGET_TYPES.has(t) ? { kind: 'widget', wtype: wtypeName(t), extras } : { kind: 'socket', type: t, extras };
    }
    return { kind: 'combo', choices: spec.filter((x) => typeof x === 'string'), extras };
}
function asObj(x) { return (x && typeof x === 'object' && !Array.isArray(x)) ? x : {}; }

// ---- tools ----
const TOOLS = [
    {
        name: 'search_nodes',
        description: 'Search the installed ComfyUI node catalogue (live /object_info) by name, display name or category. Returns class_type ids ready for get_node / make_workflow.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Substring to match (case-insensitive)' },
                category: { type: 'string', description: 'Optional: only nodes whose category contains this' },
                limit: { type: 'number', description: 'Max results (default 20)' },
            },
            required: ['query'],
        },
    },
    {
        name: 'get_node',
        description: 'Full schema of one node class: inputs split into sockets (links) vs widgets vs combos, plus outputs with types.',
        inputSchema: { type: 'object', properties: { class_type: { type: 'string' } }, required: ['class_type'] },
    },
    {
        name: 'list_workflows',
        description: 'List workflow files in the comfyui-mini library.',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'get_workflow',
        description: 'Read one library workflow (graph JSON with _meta titles merged).',
        inputSchema: { type: 'object', properties: { filename: { type: 'string' } }, required: ['filename'] },
    },
    {
        name: 'make_workflow',
        description: 'Build a workflow from plain nodes + links and save it to the library. nodes: [{id?, class_type, title?, inputs?}]; links: [{from:{node,out?}, to:{node,input}}] — each link sets to.input = [from.node, from.out||0] (ComfyUI link format). Titles become _meta.title so the run page shows them.',
        inputSchema: {
            type: 'object',
            properties: {
                filename: { type: 'string', description: 'Library filename (.json appended if missing)' },
                nodes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, class_type: { type: 'string' }, title: { type: 'string' }, inputs: { type: 'object' } }, required: ['class_type'] } },
                links: { type: 'array', items: { type: 'object', properties: { from: { type: 'object' }, to: { type: 'object' } } } },
            },
            required: ['filename', 'nodes'],
        },
    },
    {
        name: 'delete_workflow',
        description: 'Delete a library workflow (and its meta sidecar).',
        inputSchema: { type: 'object', properties: { filename: { type: 'string' } }, required: ['filename'] },
    },
];

async function callTool(name, args = {}) {
    switch (name) {
        case 'search_nodes': {
            const q = String(args.query || '').toLowerCase().trim();
            if (!q) throw new Error('query required');
            const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
            const cat = args.category ? String(args.category).toLowerCase() : null;
            const idx = await objectInfoIndex();
            const scored = [];
            for (const [cls, info] of Object.entries(idx)) {
                if (!info || typeof info !== 'object') continue;
                const catStr = String(info.category || '').toLowerCase();
                if (cat && !catStr.includes(cat)) continue;
                const disp = String(info.display_name || '').toLowerCase();
                const c = cls.toLowerCase();
                let score = 3;
                if (c.startsWith(q) || disp.startsWith(q)) score = 0;
                else if (new RegExp('\\b' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(c) || new RegExp('\\b' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(disp)) score = 1;
                else if (c.includes(q) || disp.includes(q) || catStr.includes(q) || String(info.description || '').toLowerCase().includes(q)) score = 2;
                else continue;
                scored.push({ score, class_type: cls, display_name: info.display_name || '', category: info.category || '' });
            }
            scored.sort((a, b) => a.score - b.score || a.class_type.localeCompare(b.class_type));
            return { count: scored.length, nodes: scored.slice(0, limit).map(({ score, ...rest }) => rest) };
        }
        case 'get_node': {
            const cls = String(args.class_type || '');
            const info = await api('/object_info/' + encodeURIComponent(cls));
            const entry = info[cls];
            if (!entry) throw new Error('Unknown node class: ' + cls);
            const fmt = (specs) => Object.entries(specs || {}).map(([k, spec]) => {
                const c = classifySpec(spec);
                const out = { name: k, kind: c.kind };
                if (c.kind === 'socket') out.type = c.type;
                // huge combo lists (image file dropdowns) would drown the caller:
                // show a sample plus the true count.
                if (c.kind === 'combo') {
                    out.choices = c.choices.slice(0, 40);
                    if (c.choices.length > 40) out.choices_total = c.choices.length;
                }
                if (c.wtype) out.widget = c.wtype;
                return out;
            });
            const types = Array.isArray(entry.output) ? entry.output : [];
            const names = Array.isArray(entry.output_name) ? entry.output_name : (entry.output_name ? [entry.output_name] : []);
            return {
                class_type: cls,
                display_name: entry.display_name || '',
                category: entry.category || '',
                description: entry.description || '',
                inputs: { required: fmt(entry.input?.required), optional: fmt(entry.input?.optional) },
                outputs: types.map((t, i) => ({ idx: i, type: t, name: names[i] || '' })),
            };
        }
        case 'list_workflows': {
            const data = await api('/mini/list_workflows');
            return data;
        }
        case 'get_workflow': {
            const fn = String(args.filename || '');
            if (!fn) throw new Error('filename required');
            return api('/mini/get_workflow?filename=' + encodeURIComponent(fn));
        }
        case 'make_workflow': {
            const nodes = args.nodes;
            if (!Array.isArray(nodes) || !nodes.length) throw new Error('nodes array required');
            const payload = {};
            let auto = 1;
            const idOf = (n) => {
                if (n.id !== undefined && n.id !== null) return String(n.id);
                return String(auto++);
            };
            for (const n of nodes) {
                const id = idOf(n);
                const clean = { inputs: { ...(n.inputs || {}) }, class_type: n.class_type };
                if (n.title) clean._meta = { title: n.title };
                if (payload[id]) throw new Error('duplicate node id ' + id);
                payload[id] = clean;
            }
            for (const l of (args.links || [])) {
                const from = String(l?.from?.node ?? ''), to = String(l?.to?.node ?? ''), key = l?.to?.input;
                if (!payload[from] || !payload[to] || !key) throw new Error('bad link ' + JSON.stringify(l));
                payload[to].inputs[key] = [from, Number(l?.from?.out) || 0];
            }
            let fname = String(args.filename || '');
            if (!fname) throw new Error('filename required');
            if (!fname.endsWith('.json')) fname += '.json';
            const res = await api('/mini/save_library', { method: 'POST', body: { ...payload, _save_name: fname } });
            if (res.status === 'error') throw new Error(res.message || 'save failed');
            return { saved: res.file, nodes: Object.keys(payload).length, links: (args.links || []).length };
        }
        case 'delete_workflow': {
            const fn = String(args.filename || '');
            if (!fn) throw new Error('filename required');
            return api('/mini/delete_workflow', { method: 'POST', body: { filename: fn } });
        }
        default:
            throw new Error('Unknown tool: ' + name);
    }
}

// ---- MCP stdio loop (line-delimited JSON-RPC 2.0) ----
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const ok = (id, result) => send({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        handle(JSON.parse(line)).catch((e) => console.error('[comfyui-mini-mcp]', e.message));
    }
});

async function handle(msg) {
    const { id, method, params } = msg;
    try {
        switch (method) {
            case 'initialize':
                return ok(id, {
                    protocolVersion: params?.protocolVersion || '2024-11-05',
                    capabilities: { tools: {} },
                    serverInfo: { name: 'comfyui-mini', version: '1.0.0' },
                });
            case 'notifications/initialized':
            case 'initialized':
                return undefined;
            case 'ping':
                return ok(id, {});
            case 'tools/list':
                return ok(id, { tools: TOOLS });
            case 'tools/call': {
                const name = params?.name;
                const args = params?.arguments || {};
                try {
                    const result = await callTool(name, args);
                    return ok(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
                } catch (e) {
                    return ok(id, { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true });
                }
            }
            default:
                if (id !== undefined) return err(id, -32601, 'Method not found: ' + method);
                return undefined;
        }
    } catch (e) {
        if (id !== undefined) return err(id, -32603, e.message);
    }
}

process.on('uncaughtException', (e) => console.error('[comfyui-mini-mcp] fatal:', e.message));
console.error('[comfyui-mini-mcp] ready on stdio, base ' + BASE);