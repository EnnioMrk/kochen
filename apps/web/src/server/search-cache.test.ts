import { describe, expect, it, beforeEach, vi } from "vitest";

const remote = vi.hoisted(() => ({ version: 0, bumps: 0 }));

vi.mock("@rezeptor/db", () => {
  const run = (strings: TemplateStringsArray) => {
    const text = strings.join(" ");
    if (text.includes("bump_search_cache")) {
      remote.bumps += 1;
      remote.version += 1;
    }
    return Promise.resolve([{ version: String(remote.version) }]);
  };
  const sql = Object.assign(run, { unsafe: async () => [] });
  return { db: () => sql };
});

import {
  bumpSearchCache,
  ensureFreshCache,
  normalizeWish,
  readResult,
  readWish,
  resetSearchCache,
  SEARCH_TTL_MS,
  searchCacheVersion,
  TtlCache,
  writeResult,
  writeWish,
} from "./search-cache";

beforeEach(() => {
  resetSearchCache();
  remote.version = 0;
  remote.bumps = 0;
  vi.useRealTimers();
});

describe("TtlCache", () => {
  it("drops an entry when its hour is over", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    const cache = new TtlCache<number>(SEARCH_TTL_MS, 10);
    cache.set("a", 1);
    expect(cache.get("a")).toBe(1);
    vi.setSystemTime(new Date("2026-01-01T10:59:00Z"));
    expect(cache.get("a")).toBe(1);
    vi.setSystemTime(new Date("2026-01-01T11:00:01Z"));
    expect(cache.get("a")).toBeUndefined();
    vi.useRealTimers();
  });

  it("forgets the least recently used entry first", () => {
    const cache = new TtlCache<number>(SEARCH_TTL_MS, 2);
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
  });
});

describe("search cache", () => {
  it("reads the same wish back, whatever the spacing and case", () => {
    expect(normalizeWish("  Schnelle   Suppe ")).toBe("schnelle suppe");
    writeWish("u1", "Schnelle Suppe", { filter: { tagsAll: [] }, problems: [], repairs: 0 });
    expect(readWish("u1", "  schnelle   suppe ")?.repairs).toBe(0);
    // Another user gets nothing: a wish is personal.
    expect(readWish("u2", "Schnelle Suppe")).toBeUndefined();
  });

  it("keeps a filter result for one hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    writeResult("u1", { tagsAll: ["vegetarisch"] }, 0, { total: 4 });
    expect(readResult("u1", { tagsAll: ["vegetarisch"] }, 0)).toEqual({ total: 4 });
    vi.setSystemTime(new Date("2026-01-01T11:00:01Z"));
    expect(readResult("u1", { tagsAll: ["vegetarisch"] }, 0)).toBeUndefined();
    vi.useRealTimers();
  });

  it("drops local entries when another process bumps the shared version", async () => {
    writeResult("u1", {}, 0, { total: 4 });
    writeWish("u1", "Suppe", { filter: {}, problems: [], repairs: 0 });
    await ensureFreshCache();
    expect(readResult("u1", {}, 0)).toEqual({ total: 4 });

    // Another web process saves a recipe.
    remote.version = 7;
    const later = Date.now() + 3_000;
    vi.useFakeTimers();
    vi.setSystemTime(later);
    await ensureFreshCache();
    expect(readResult("u1", {}, 0)).toBeUndefined();
    expect(readWish("u1", "Suppe")).toBeUndefined();
    vi.useRealTimers();
  });

  it("tells the database when this process writes a recipe", async () => {
    bumpSearchCache();
    await Promise.resolve();
    expect(remote.bumps).toBe(1);
  });

  it("drops every entry when a recipe is written", () => {
    writeResult("u1", {}, 0, { total: 4 });
    writeWish("u1", "Suppe", { filter: {}, problems: [], repairs: 0 });
    const before = searchCacheVersion();
    bumpSearchCache();
    expect(searchCacheVersion()).toBe(before + 1);
    expect(readResult("u1", {}, 0)).toBeUndefined();
    expect(readWish("u1", "Suppe")).toBeUndefined();
  });
});
