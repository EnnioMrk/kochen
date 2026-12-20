import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fillWorkerTemplate } from "../../../../../scripts/sw-precache";

const ORIGIN = "https://rezeptor.test";
const SHELL = "rezeptor-shell-testbuild";
const API = "rezeptor-api-v1";
const SHELL_FILES = ["/index.html", "/assets/app-AAA.js"];

type Handler = (event: Record<string, unknown>) => void;

/** A Request that keeps its URL, so the worker can read it without a network stack. */
class FakeRequest {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
  readonly destination: string;
  readonly headers: Headers;

  constructor(input: string | FakeRequest, init: Record<string, unknown> = {}) {
    const base = typeof input === "string" ? input : input.url;
    this.url = new URL(base, ORIGIN).toString();
    this.method = (init.method as string | undefined) ?? "GET";
    this.mode = (init.mode as string | undefined) ?? "cors";
    this.destination = (init.destination as string | undefined) ?? "";
    this.headers = new Headers(init.headers as Record<string, string> | undefined);
  }
}

class FakeCache {
  readonly entries = new Map<string, { body: string; status: number; type: string }>();

  async put(target: FakeRequest | string, response: Response): Promise<void> {
    this.entries.set(keyOf(target), {
      body: await response.text(),
      status: response.status,
      type: response.headers.get("content-type") ?? "",
    });
  }

  async match(target: FakeRequest | string, init?: { ignoreSearch?: boolean }): Promise<Response | undefined> {
    const hit = this.entries.get(keyOf(target, init?.ignoreSearch));
    if (!hit) return undefined;
    return new Response(hit.body, { status: hit.status, headers: { "content-type": hit.type } });
  }

  async keys(): Promise<FakeRequest[]> {
    return [...this.entries.keys()].map((url) => new FakeRequest(url));
  }

  async delete(target: FakeRequest | string): Promise<boolean> {
    return this.entries.delete(keyOf(target));
  }
}

function keyOf(target: FakeRequest | string, ignoreSearch = false): string {
  const url = typeof target === "string" ? new URL(target, ORIGIN).toString() : target.url;
  if (!ignoreSearch) return url;
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

type Harness = {
  listeners: Map<string, Handler>;
  store: Map<string, FakeCache>;
  fetchMock: ReturnType<typeof vi.fn>;
  skipWaiting: ReturnType<typeof vi.fn>;
  network: Map<string, () => Response>;
  offline: { value: boolean };
  request: (path: string, init?: Record<string, unknown>) => FakeRequest;
  dispatch: (type: string, event: Record<string, unknown>) => Promise<Response | undefined>;
};

async function loadWorker(): Promise<Harness> {
  const listeners = new Map<string, Handler>();
  const store = new Map<string, FakeCache>();
  const network = new Map<string, () => Response>();
  const offline = { value: false };
  const skipWaiting = vi.fn();

  const fetchMock = vi.fn(async (request: FakeRequest) => {
    if (offline.value) throw new TypeError("offline");
    const route = network.get(new URL(request.url).pathname);
    if (!route) throw new TypeError(`no route ${request.url}`);
    return route();
  });

  const caches = {
    async open(name: string) {
      let cache = store.get(name);
      if (!cache) {
        cache = new FakeCache();
        store.set(name, cache);
      }
      return cache;
    },
    async keys() {
      return [...store.keys()];
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => listeners.set(type, handler),
    skipWaiting,
    clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []) },
    registration: { showNotification: vi.fn(async () => undefined) },
  };

  const source = await readFile(new URL("../../../public/sw.js", import.meta.url), "utf8");
  const code = fillWorkerTemplate(source, { version: "testbuild", files: SHELL_FILES });
  new Function(
    "self",
    "caches",
    "fetch",
    "Request",
    "Response",
    "Headers",
    "atob",
    "setTimeout",
    "console",
    code,
  )(self, caches, fetchMock, FakeRequest, Response, Headers, atob, setTimeout, console);

  async function dispatch(type: string, event: Record<string, unknown>) {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    const handler = listeners.get(type);
    if (!handler) throw new Error(`no ${type} listener`);
    handler({
      ...event,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      respondWith: (promise: Promise<Response>) => {
        responded = promise;
      },
    });
    const result = responded ? await responded : undefined;
    await Promise.allSettled(waits);
    return result;
  }

  return {
    listeners,
    store,
    fetchMock,
    skipWaiting,
    network,
    offline,
    request: (path, init) => new FakeRequest(path, init),
    dispatch,
  };
}

function html(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function token(sub: string): string {
  return `head.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.sig`;
}

let harness: Harness;

beforeEach(async () => {
  harness = await loadWorker();
  harness.network.set("/index.html", () => html("<html>shell</html>"));
  harness.network.set("/assets/app-AAA.js", () => new Response("console.log(1)"));
  await harness.dispatch("install", {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("install", () => {
  it("stores every shell file", async () => {
    const cache = harness.store.get(SHELL);
    expect([...(cache?.entries.keys() ?? [])].sort()).toEqual(
      SHELL_FILES.map((path) => `${ORIGIN}${path}`).sort(),
    );
  });

  it("keeps the current worker waiting until the page asks", () => {
    expect(harness.skipWaiting).not.toHaveBeenCalled();
  });
});

describe("navigation", () => {
  it("opens the stored shell when the network is away", async () => {
    harness.offline.value = true;
    const response = await harness.dispatch("fetch", {
      request: harness.request("/einkauf", { mode: "navigate" }),
    });
    expect(await response?.text()).toBe("<html>shell</html>");
  });

  it("takes the new page from the network and keeps it", async () => {
    harness.network.set("/einkauf", () => html("<html>new</html>"));
    const response = await harness.dispatch("fetch", {
      request: harness.request("/einkauf", { mode: "navigate" }),
    });
    expect(await response?.text()).toBe("<html>new</html>");
    const cache = harness.store.get(SHELL);
    expect(await (await cache?.match("/index.html"))?.text()).toBe("<html>new</html>");
  });
});

describe("r2 images", () => {
  const r2 = "https://bucket.eu.r2.cloudflarestorage.com/kochen/photo.webp?e=1&s=signed";

  it("lets a CORS fetch reach the network", async () => {
    harness.fetchMock.mockClear();
    const response = await harness.dispatch("fetch", {
      request: harness.request(r2, { mode: "cors" }),
    });
    expect(response).toBeUndefined();
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it("keeps an image element load in the photo cache", async () => {
    harness.network.set(
      "/kochen/photo.webp",
      () => new Response("image-bytes", { status: 200, headers: { "content-type": "image/webp" } }),
    );
    const response = await harness.dispatch("fetch", {
      request: harness.request(r2, { mode: "no-cors", destination: "image" }),
    });
    expect(await response?.text()).toBe("image-bytes");
    expect(harness.store.has("rezeptor-images-v1")).toBe(true);
  });
});

describe("api answers", () => {
  const request = (sub: string) =>
    harness.request("/api/recipes", { headers: { authorization: `Bearer ${token(sub)}` } });

  it("stores a GET answer and serves it offline", async () => {
    harness.network.set("/api/recipes", () => json({ ok: true, data: [1, 2] }));
    const online = await harness.dispatch("fetch", { request: request("anna") });
    expect(await online?.text()).toContain('"data":[1,2]');

    harness.offline.value = true;
    const offline = await harness.dispatch("fetch", { request: request("anna") });
    expect(await offline?.text()).toContain('"data":[1,2]');
  });

  it("keeps accounts apart", async () => {
    harness.network.set("/api/recipes", () => json({ ok: true, data: "anna" }));
    await harness.dispatch("fetch", { request: request("anna") });

    harness.offline.value = true;
    await expect(harness.dispatch("fetch", { request: request("ben") })).rejects.toThrow("offline");
  });

  it("leaves the version check to the network", async () => {
    harness.fetchMock.mockClear();
    const response = await harness.dispatch("fetch", {
      request: harness.request("/api/version"),
    });
    expect(response).toBeUndefined();
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it("does not store an error answer", async () => {
    harness.network.set("/api/me", () => new Response("{}", { status: 401 }));
    await harness.dispatch("fetch", { request: harness.request("/api/me") });
    const cache = harness.store.get(API);
    expect(cache?.entries.size ?? 0).toBe(0);
  });

  it("drops the stored answers when the account signs out", async () => {
    harness.network.set("/api/recipes", () => json({ ok: true, data: [] }));
    await harness.dispatch("fetch", { request: request("anna") });
    expect(harness.store.get(API)?.entries.size).toBe(1);

    await harness.dispatch("message", { data: { type: "clear-api-cache" } });
    expect(harness.store.has(API)).toBe(false);
  });
});
