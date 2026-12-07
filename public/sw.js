// Service worker for a plain browser only (the Barvysta TV app has its own offline store and does not register it).
// Stored files (the bundle, photos, videos) come from Cache Storage when the network fails.
// The page shell (/s, scripts, fonts) is saved on each load and used when the network fails.
const STORE = 'barvysta-offline-v1';
const SHELL = 'barvysta-shell-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return;
  const shell = url.origin === location.origin;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (shell && res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(req, { cacheName: STORE })) || (await caches.match(req, { cacheName: SHELL })) || Response.error()),
  );
});
