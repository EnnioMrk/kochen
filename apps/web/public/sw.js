// Push and update hints need a service worker. The app itself is online only:
// the old shell cache held no JavaScript, so offline never rendered a page.
// This file keeps push, serves photos from a local cache, and drops the shell
// cache. A navigation-only fetch handler keeps the PWA installable.
// Bump SW_VERSION in src/client/lib/sw.ts when this file changes.
const CACHE_PREFIXES = ["rezeptor-shell-", "kochen-"];
const IMAGE_CACHE = "rezeptor-images-v1";
const IMAGE_LIMIT = 300;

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

async function imageFromCache(request, url) {
  const cache = await caches.open(IMAGE_CACHE);
  // The signed query changes every hour. The object path does not.
  const key = url.origin + url.pathname;
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.status === 200 || response.type === "opaque") {
    await cache.put(key, response.clone());
    const keys = await cache.keys();
    if (keys.length > IMAGE_LIMIT) {
      await Promise.all(keys.slice(0, keys.length - IMAGE_LIMIT).map((item) => cache.delete(item)));
    }
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request));
    return;
  }
  const url = new URL(request.url);
  if (request.destination === "image" && url.hostname.endsWith(".r2.cloudflarestorage.com")) {
    event.respondWith(imageFromCache(request, url));
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "clear-image-cache") {
    event.waitUntil(caches.delete(IMAGE_CACHE));
  }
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
