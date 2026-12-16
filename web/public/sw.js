// Lumen service worker (docs/UPDATES.md "Behaviour"): the app shell works offline; light state never comes from cache.
// The build stamps VERSION (vite.config.ts, swVersion), so every deploy changes this file's bytes: the
// browser installs the new worker, which caches the new shell, and activate drops the old caches.
const VERSION = '__LUMEN_BUILD__';
const SHELL = `lumen-shell-${VERSION}`;
const ASSETS = `lumen-assets-${VERSION}`;

// The hashed files index.html loads up front (entry script, CSS, modulepreloads).
const assetRefs = (html) => [...new Set(html.match(/\/assets\/[^"'\s)]+/g) || [])];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    const res = await fetch('/', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`shell ${res.status}`);
    const html = await res.clone().text();
    await shell.put('/', res);
    await shell.addAll(['/manifest.webmanifest', '/icons/icon.svg']);
    // So an offline launch right after an update still has the new bundles.
    await (await caches.open(ASSETS)).addAll(assetRefs(html));
    // No skipWaiting here: a new build waits until the owner presses Update now (docs/UPDATES.md), or
    // every Lumen window is closed. The very first install has nothing to wait for and activates at once.
  })());
});

// The page talks to the waiting worker: Update now (SKIP_WAITING), and which build it is (GET_VERSION).
self.addEventListener('message', (e) => {
  const type = e.data && e.data.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (type === 'GET_VERSION' && e.ports && e.ports[0]) {
    e.ports[0].postMessage({ version: VERSION });
  }
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/config.json') return;

  if (url.pathname.startsWith('/assets/')) {
    // Hashed file names: cache first. The cache is per build, so it never outgrows one deploy.
    e.respondWith(caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      // Clone before the page starts reading the body.
      if (res.ok) e.waitUntil(c.put(e.request, res.clone()));
      return res;
    }));
    return;
  }

  if (e.request.mode === 'navigate') {
    // Network first so a deploy shows at once; the cached shell when offline.
    e.respondWith(fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone(); // now, while the body is unread; the page consumes `res`
        e.waitUntil(caches.open(SHELL).then((c) => c.put('/', copy)));
      }
      return res;
    }).catch(() => caches.match('/')));
  }
});
