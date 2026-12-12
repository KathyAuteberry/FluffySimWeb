// Serves the assets the page extracted from the player's own game install (Cache Storage),
// falling back to the network for anything not extracted.
const CACHE = 'fluffysim-assets';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || !url.pathname.includes('/assets/') || e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(url.origin + url.pathname)).then((hit) => hit ?? fetch(e.request)));
});
