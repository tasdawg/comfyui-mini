// ComfyUI Mini — minimal service worker.
// Deliberately tiny: it only satisfies the "registered SW with a fetch
// handler" installability requirement and gives a friendly offline page.
// Page navigations are network-first (deploys show up immediately); every
// /mini data, API and asset request passes straight through untouched, so
// nothing can go stale.
self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET' || req.mode !== 'navigate') return;
    event.respondWith(
        fetch(req).catch(() => new Response(
            'Offline — ComfyUI Mini needs the ComfyUI server to be reachable.',
            { status: 503, headers: { 'Content-Type': 'text/plain' } }
        ))
    );
});
