// Push and update hints need a service worker. The app itself is online only:
// the old shell cache held no JavaScript, so offline never rendered a page.
// This file keeps push and drops the cache. A navigation-only fetch handler
// keeps the PWA installable without putting assets or images behind the worker.
// Bump SW_VERSION in src/client/lib/sw.ts when this file changes.
const CACHE_PREFIXES = ["rezeptor-shell-", "kochen-"];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  event.respondWith(fetch(request));
});

self.addEventListener("push", (event) => {
  let data = { title: "Rezeptor", body: "Neues Ereignis", url: "/" };
  try { data = { ...data, ...event.data.json() }; } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon-192.png?v=5",
      badge: "/badge-96.png?v=5",
      data: { url: data.url },
      tag: data.tag || undefined,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const hit = list.find((client) => new URL(client.url).pathname === new URL(url, self.location.origin).pathname);
      if (hit) return hit.focus();
      return clients.openWindow(url);
    }),
  );
});
