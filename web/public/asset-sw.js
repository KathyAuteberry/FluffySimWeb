// Serves the assets the page extracted from the player's own game install (Cache Storage). In
// development anything not extracted comes from the server; a built page registers this file with
// ?own, and then nothing does: the server has no game files, and must not be asked for them.
const CACHE = "fluffysim-assets", OWN = new URL(location.href).searchParams.has("own");
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || !url.pathname.includes("/assets/") || e.request.method !== "GET") return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(url.origin + url.pathname))
    .then((hit) => hit ?? (OWN ? new Response(null, { status: 404 }) : fetch(e.request))));
});
