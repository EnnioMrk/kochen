import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A memory-only localStorage, so the module sees a real Storage shape. */
function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

async function load() {
  vi.resetModules();
  return import("./recent-searches");
}

beforeEach(() => {
  vi.stubGlobal("window", {
    localStorage: fakeStorage(),
    dispatchEvent: () => true,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("recent searches", () => {
  it("starts empty", async () => {
    const list = await load();
    expect(list.readRecentSearches()).toEqual([]);
  });

  it("keeps the newest term on top", async () => {
    const list = await load();
    list.addRecentSearch("pasta");
    list.addRecentSearch("suppe");
    expect(list.readRecentSearches()).toEqual(["suppe", "pasta"]);
  });

  it("moves a repeat up instead of adding it twice", async () => {
    const list = await load();
    list.addRecentSearch("pasta");
    list.addRecentSearch("suppe");
    list.addRecentSearch("PASTA");
    expect(list.readRecentSearches()).toEqual(["PASTA", "suppe"]);
  });

  it("trims and collapses spaces, and ignores an empty term", async () => {
    const list = await load();
    list.addRecentSearch("  schnelle   gerichte ");
    list.addRecentSearch("   ");
    expect(list.readRecentSearches()).toEqual(["schnelle gerichte"]);
  });

  it("keeps at most eight terms", async () => {
    const list = await load();
    for (let index = 0; index < 10; index += 1) list.addRecentSearch(`suche ${index}`);
    expect(list.readRecentSearches()).toHaveLength(8);
    expect(list.readRecentSearches()[0]).toBe("suche 9");
  });

  it("drops one term and clears all", async () => {
    const list = await load();
    list.addRecentSearch("pasta");
    list.addRecentSearch("suppe");
    expect(list.removeRecentSearch("PASTA")).toEqual(["suppe"]);
    expect(list.clearRecentSearches()).toEqual([]);
  });

  it("survives broken stored data", async () => {
    const list = await load();
    window.localStorage.setItem("rezeptor.search.recent.v1", "{not json");
    expect(list.readRecentSearches()).toEqual([]);
    window.localStorage.setItem("rezeptor.search.recent.v1", JSON.stringify([1, "ok", null, "  "]));
    expect(list.readRecentSearches()).toEqual(["ok"]);
  });
});
