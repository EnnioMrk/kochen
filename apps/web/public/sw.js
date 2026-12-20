// The installed app runs from this worker when the network is away.
//
// The build writes two values into this file (scripts/sw-precache.ts):
//   BUILD     the content hash of the shell files in dist/
//   PRECACHE  every shell file: index.html, hashed assets, fonts and icons
//
// The shell answers a navigation from the new build, and it keeps the last
// answer of each GET `/api` route per account. Reading stays possible; a
// write needs the network and shows the connection message.
//
// A new version is ready as a waiting worker. The update strip asks it to
// take over right before the page reloads, so an open page never loses the
// files it still needs.
const BUILD = "__SW_BUILD__";
const PRECACHE = __SW_PRECACHE__;

const SHELL_CACHE = `rezeptor-shell-${BUILD}`;
const SHELL_PREFIX = "rezeptor-shell-";
const SHELL_ENTRY = "/index.html";
const SHELL_PATHS = new Set(PRECACHE);
const API_CACHE = "rezeptor-api-v1";
const IMAGE_CACHE = "rezeptor-images-v1";
const API_LIMIT = 200;
const IMAGE_LIMIT = 300;
/** A navigation waits this long for the network, then opens from the cache. */
const NAV_TIMEOUT_MS = 2500;

self.addEventListener("install", (event) => {
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(SHELL_PREFIX) && key !== SHELL_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/** Fill the shell cache. One failed icon must not lose the whole shell. */
async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  const results = await Promise.allSettled(
    PRECACHE.map(async (path) => {
      // `reload` skips the HTTP cache, so the shell is the bytes of this build.
      const response = await fetch(new Request(path, { cache: "reload" }));
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      await cache.put(path, response);
    }),
  );
  const failed = results.filter((result) => result.status === "rejected");
  if (failed.length > 0) {
    console.warn(`service worker: ${failed.length} shell files did not load`, failed[0]);
  }
  // The entry is the one file an offline start cannot do without.
  if (!(await cache.match(SHELL_ENTRY))) {
    throw new Error("service worker: index.html is not in the shell cache");
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (request.mode === "navigate") {
    event.respondWith(navigate(event, request));
    return;
  }

  if (url.origin !== self.location.origin) {
    // Photos sit in an R2 bucket and carry a signature that changes hourly.
    // An image element asks without CORS and may keep an opaque copy. A CORS
    // fetch must reach the network: an opaque cache hit is a network error.
    if (
      url.hostname.endsWith(".r2.cloudflarestorage.com") &&
      (request.destination === "image" || request.mode === "no-cors")
    ) {
      event.respondWith(imageFromCache(request, url));
    }
    return;
  }

  if (SHELL_PATHS.has(url.pathname)) {
    event.respondWith(shellFile(request));
    return;
  }

  if (request.destination === "image") {
    event.respondWith(imageFromCache(request, url));
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    // The version check must see the live answer, never a stored one.
    if (url.pathname === "/api/version") return;
    event.respondWith(apiFromCache(request));
    return;
  }

  event.respondWith(shellFile(request));
});

/**
 * The network answers with the new build. A slow or absent network opens the
 * stored shell, and the network answer still replaces it for the next start.
 */
async function navigate(event, request) {
  const cache = await caches.open(SHELL_CACHE);
  const shell = await cache.match(SHELL_ENTRY);
  const network = fetch(request).then(async (response) => {
    if (response.ok) {
      await cache.put(SHELL_ENTRY, response.clone());
    }
    return response;
  });
  // The stored answer can arrive before the network answer; keep both alive.
  event.waitUntil(network.then(() => undefined).catch(() => undefined));
  if (!shell) {
    try {
      return await network;
    } catch {
      return Response.error();
    }
  }
  const fresh = await Promise.race([network, delay(NAV_TIMEOUT_MS)]).catch(() => null);
  return fresh || shell;
}

/** An icon carries `?v=` and a chunk carries a content hash. Ignore the query. */
async function shellFile(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const response = await fetch(request);
  // A hashed file under `/assets/` never changes under its name.
  if (response.ok && new URL(request.url).pathname.startsWith("/assets/")) {
    const copy = response.clone();
    await cache.put(request, copy).catch(() => undefined);
  }
  return response;
}

/**
 * One cache entry per account and URL. `sub` is the platform account inside
 * the bearer token; without a readable token the request is not stored.
 */
function cacheKey(request) {
  const origin = self.location.origin;
  const url = new URL(request.url);
  const account = accountOf(request);
  if (!account) return null;
  return new Request(`${origin}/__offline/${account}${url.pathname}${url.search}`, {
    method: "GET",
  });
}

function accountOf(request) {
  const header = request.headers.get("authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "=")));
    const sub = claims && claims.sub;
    return typeof sub === "string" && sub ? encodeURIComponent(sub) : null;
  } catch {
    return null;
  }
}

/** The network answer wins; a dropped connection or a 5xx falls back to it. */
async function apiFromCache(request) {
  const key = cacheKey(request);
  const cache = await caches.open(API_CACHE);
  try {
    const response = await fetch(request);
    const type = response.headers.get("content-type") || "";
    if (key && response.ok && type.includes("application/json")) {
      await cache.put(key, response.clone());
      await trim(cache, API_LIMIT);
    }
    if (key && response.status >= 500) {
      const hit = await cache.match(key);
      if (hit) return hit;
    }
    return response;
  } catch (error) {
    if (key) {
      const hit = await cache.match(key);
      if (hit) return hit;
    }
    throw error;
  }
}

async function trim(cache, limit) {
  const keys = await cache.keys();
  if (keys.length <= limit) return;
  await Promise.all(keys.slice(0, keys.length - limit).map((key) => cache.delete(key)));
}

/** Photos keep their object path as key; the signed query changes every hour. */
async function imageFromCache(request, url) {
  const cache = await caches.open(IMAGE_CACHE);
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

function delay(ms) {
  return new Promise((resolve) => setTimeout(() => resolve(null), ms));
}

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;
  if (type === "clear-image-cache") event.waitUntil(caches.delete(IMAGE_CACHE));
  if (type === "clear-api-cache") event.waitUntil(caches.delete(API_CACHE));
  // The update strip lets the waiting worker take over before it reloads.
  if (type === "skip-waiting") self.skipWaiting();
});

self.addEventListener("push", (event) => {
  let data = { title: "Rezeptor", body: "Neues Ereignis", url: "/" };
  try {
    data = { ...data, ...event.data.json() };
  } catch {}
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
      const hit = list.find(
        (client) => new URL(client.url).pathname === new URL(url, self.location.origin).pathname,
      );
      if (hit) return hit.focus();
      return clients.openWindow(url);
    }),
  );
});
