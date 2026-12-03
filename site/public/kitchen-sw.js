/*
 * Perfetto Kitchen's service worker: shows a notification for each new
 * pickup order or catering request the backend pushes (worker/src/push.js),
 * and opens the kitchen app when one is tapped. It doesn't cache anything:
 * the app always loads fresh.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { m = { body: event.data ? event.data.text() : "" }; }
  const icon = new URL("icons/kitchen-192.png", self.location).href;
  event.waitUntil(Promise.all([
    self.registration.showNotification(m.title || "Perfetto Kitchen", {
      body: m.body || "",
      icon,
      badge: icon,
      tag: m.tag || undefined,
      renotify: !!m.tag,
      data: { url: m.url || "" },
    }),
    // An open kitchen app refreshes right away instead of at its next check
    self.clients.matchAll({ type: "window" }).then((list) => list.forEach((c) => c.postMessage({ type: "refresh" }))),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = self.registration.scope + ((event.notification.data && event.notification.data.url) || "");
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      open.postMessage({ type: "open", url: target });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
