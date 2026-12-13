import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type PlatformModule = typeof import("./platform");

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ ok: true, data }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function load(): Promise<PlatformModule> {
  vi.resetModules();
  return import("./platform");
}

beforeEach(() => {
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("platformToken offline", () => {
  it("uses the stored token without a network", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem(
      "rezeptor.platformToken.offline",
      JSON.stringify({ token: "stale", at: 0 }),
    );

    const platform = await load();
    await expect(platform.platformToken()).resolves.toBe("stale");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a connection failure when no token was ever stored", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    vi.stubGlobal("fetch", vi.fn());

    const platform = await load();
    const error = await platform.platformToken().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(platform.PlatformError);
    expect((error as InstanceType<typeof platform.PlatformError>).status).toBe(0);
  });
});

describe("platformToken online", () => {
  it("exchanges an expired token and keeps an offline copy", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const fetchMock = vi.fn(async () => jsonResponse({ token: "fresh", expiresIn: 300 }));
    vi.stubGlobal("fetch", fetchMock);
    sessionStorage.setItem(
      "rezeptor.platformToken",
      JSON.stringify({ token: "old", at: 0 }),
    );

    const platform = await load();
    await expect(platform.platformToken()).resolves.toBe("fresh");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem("rezeptor.platformToken.offline") ?? "{}")).toMatchObject({
      token: "fresh",
    });
  });

  it("keeps a fresh token without a request", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    sessionStorage.setItem(
      "rezeptor.platformToken",
      JSON.stringify({ token: "fresh", at: Date.now() }),
    );

    const platform = await load();
    await expect(platform.platformToken()).resolves.toBe("fresh");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("clearToken", () => {
  it("drops the session token and the offline copy", async () => {
    const platform = await load();
    sessionStorage.setItem("rezeptor.platformToken", JSON.stringify({ token: "a", at: 1 }));
    localStorage.setItem("rezeptor.platformToken.offline", JSON.stringify({ token: "a", at: 1 }));

    platform.clearToken();

    expect(sessionStorage.getItem("rezeptor.platformToken")).toBeNull();
    expect(localStorage.getItem("rezeptor.platformToken.offline")).toBeNull();
  });
});
