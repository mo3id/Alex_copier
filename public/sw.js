/*
 * A service worker that only exists to get rid of service workers.
 *
 * The app is not a PWA and never registered one, but a browser that once had a
 * worker on this origin keeps serving the old shell from its cache, which leaves
 * the dashboard stuck on the splash with no way out for a user who does not know
 * what a cache is. This file unregisters itself, deletes every cache and takes
 * the page over only long enough to do it.
 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      } catch {
        // Nothing cached under this origin: nothing to clear.
      }
      try {
        await self.registration.unregister();
      } catch {
        // Already gone.
      }
      const clients = await self.clients.matchAll({ type: "window" });
      for (const client of clients) client.navigate(client.url).catch(() => {});
    })(),
  );
});
