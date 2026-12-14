import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * Route test for search. The database, the model and the repo are replaced, so
 * the test proves the wiring: one model call per wish, a cached wish costs
 * nothing, and a chip edit never asks the model.
 */

const state = vi.hoisted(() => ({
  providerCalls: 0,
  queries: [] as string[],
  answer: {} as Record<string, unknown>,
  page: [{ id: "11111111-1111-4111-8111-111111111111", title: "Suppe", similarity: null, total: 30 }],
  user: { id: "22222222-2222-4222-8222-222222222222", name: "Ich" },
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (_strings: TemplateStringsArray, ..._values: unknown[]) => {
      if (_strings.join("?").includes("from tags")) return Promise.resolve([{ slug: "plaetzchen" }]);
      return Promise.resolve([]);
    },
    {
      unsafe: async (text: string) => {
        state.queries.push(text);
        if (text.includes("count(*) over()")) return state.page;
        if (text.includes("insert into search_events")) return [];
        if (text.startsWith("select count(*)")) return [{ count: 2 }];
        return [];
      },
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
    },
  );
  return { db: () => sql };
});

vi.mock("../auth", () => ({
  requireUser: async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
    c.set("user", state.user);
    await next();
  },
}));

vi.mock("../ai", () => ({
  rateLimit: () => undefined,
  aiCall: async (fn: (provider: unknown) => Promise<unknown>) => {
    state.providerCalls += 1;
    return fn({
      name: "test",
      parseFilter: async () => state.answer,
    });
  },
}));

vi.mock("../queue", () => ({
  searchQueue: { run: async <T>(work: () => Promise<T>) => work() },
}));

vi.mock("../repo", () => ({
  friendIdsOf: async () => [],
  mapFlat: (row: unknown) => row,
  recipeSelectWith: (extra: string) => `select r.*${extra ? `, ${extra}` : ""} from recipes r`,
  toSummaries: async (rows: Array<{ id: string }>) => rows.map((row) => ({ id: row.id, title: "Suppe" })),
}));

const { search } = await import("./search");
const { bumpSearchCache, resetSearchCache } = await import("../search-cache");
const { errorResponse } = await import("../errors");
const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/search", search);

function post(path: string, body: unknown) {
  return app.fetch(
    new Request(`http://localhost/api/search${path === "/" ? "" : path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  resetSearchCache();
  state.providerCalls = 0;
  state.queries = [];
  state.answer = {};
});

describe("search route", () => {
  it("asks the model once and reuses the wish and its result", async () => {
    const first = await post("/", { query: "eine schnelle Suppe" });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { data: { total: number; hasMore: boolean; filter: unknown } };
    expect(firstBody.data.total).toBe(30);
    expect(firstBody.data.hasMore).toBe(true);
    expect(state.providerCalls).toBe(1);
    expect(state.queries.some((text) => text.includes("count(*) over()"))).toBe(true);

    const queriesAfterFirst = state.queries.length;
    const again = await post("/", { query: "  Eine schnelle   Suppe " });
    expect(again.status).toBe(200);
    // Same wish: no model, no database.
    expect(state.providerCalls).toBe(1);
    expect(state.queries.length).toBe(queriesAfterFirst);
  });

  it("edits a filter without a model call", async () => {
    const response = await post("/refine", { filter: { maxMinutes: 30 }, offset: 0 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { total: number; notes: string[]; filter: { maxMinutes: number | null } };
    };
    expect(body.data.filter.maxMinutes).toBe(30);
    expect(body.data.total).toBe(30);
    // The count runs on the narrowed filter, not on the whole library.
    expect(body.data.notes.some((note) => note.includes("keine Zeitangabe"))).toBe(true);
    expect(state.providerCalls).toBe(0);
  });

  it("asks again after a recipe write", async () => {
    await post("/", { query: "eine schnelle Suppe" });
    expect(state.providerCalls).toBe(1);
    bumpSearchCache();
    await post("/", { query: "eine schnelle Suppe" });
    expect(state.providerCalls).toBe(2);
  });

  it("refuses a wish that is not text", async () => {
    const response = await post("/", { query: "" });
    expect(response.status).toBe(400);
    expect(state.providerCalls).toBe(0);
  });

  it("refuses a wish that is only space", async () => {
    const response = await post("/", { query: "   " });
    expect(response.status).toBe(400);
    expect(state.providerCalls).toBe(0);
  });

  it("does not hand one wish's notes to another wish on the same filter", async () => {
    const first = await post("/refine", { filter: { tagsAll: ["gibt-es-nicht"] } });
    const firstBody = (await first.json()) as { data: { notes: string[] } };
    expect(firstBody.data.notes.some((note) => note.includes("Nicht übernommen"))).toBe(true);

    const second = await post("/refine", { filter: {} });
    const secondBody = (await second.json()) as { data: { notes: string[] } };
    expect(secondBody.data.notes.some((note) => note.includes("gibt-es-nicht"))).toBe(false);
  });

  it("widens a one-word tag answer to a tag or title search", async () => {
    state.answer = { tagsAll: ["plaetzchen"] };
    const response = await post("/", { query: "Plätzchen" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { filter: { tagsAll: string[]; logic: unknown } };
    };
    expect(body.data.filter.tagsAll).toEqual([]);
    expect(body.data.filter.logic).toEqual({ or: [{ tag: "plaetzchen" }, { text: "Plätzchen" }] });
    // One query needs both the tag and the title word.
    const query = state.queries.find((text) => text.includes("count(*) over()")) ?? "";
    expect(query).toContain("recipe_tags");
    expect(query).toContain("r.title ~*");
  });
});
