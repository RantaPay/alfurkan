// Offline use is switched off for now. The earlier offline worker is kept at
// src/lib/offline/service-worker.js.disabled for later work.
// This worker replaces it on devices that installed it: it clears the saved
// screens, removes itself, and reloads open tabs so they come from the server.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("alfurqan-")).map((key) => caches.delete(key)));
    await self.registration.unregister();
    const windows = await self.clients.matchAll({ type: "window" });
    windows.forEach((client) => client.navigate(client.url));
  })());
});
