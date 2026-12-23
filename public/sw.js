/* VEX Lab service worker: caches the app shell so the builder works offline. */
const CACHE = 'vexlab-v3';
const CORE = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/vex-icon.svg?v=3',
  '/icons/apple-touch-icon.png?v=3',
  '/icons/icon-192.png?v=3',
  '/icons/icon-512.png?v=3',
  '/icons/icon-512-maskable.png?v=3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        CORE.map((url) =>
          cache.add(url).catch(() => {
            // One missing file must not stop the install.
          }),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith('vexlab-') && key !== CACHE).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // Never cache API calls (status, chat, scan). They need the live server.
  if (url.pathname.startsWith('/api/')) return;

  // Pages: try the network first so updates show up, then fall back to the cached shell.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res && res.ok && (res.headers.get('content-type') || '').includes('text/html')) {
            const copy = res.clone();
            const cache = await caches.open(CACHE);
            cache.put('/index.html', copy).catch(() => undefined);
          }
          return res;
        } catch {
          const cache = await caches.open(CACHE);
          const cached = (await cache.match('/index.html')) || (await cache.match('/'));
          return cached || new Response('VEX Lab is offline and has no saved copy yet.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
        }
      })(),
    );
    return;
  }

  // Manifest and icons: try the network first so a deploy updates them, then use the cache.
  if (url.pathname === '/manifest.webmanifest' || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await fetch(req);
          if (res && res.ok && res.type === 'basic') {
            cache.put(req, res.clone()).catch(() => undefined);
          }
          return res;
        } catch {
          const cached = await cache.match(req);
          return cached || new Response('Offline', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
        }
      })(),
    );
    return;
  }

  // Static files: serve from the cache first, then save good responses for next time.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.ok && res.type === 'basic') {
          cache.put(req, res.clone()).catch(() => undefined);
        }
        return res;
      } catch {
        return new Response('Offline', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
    })(),
  );
});
