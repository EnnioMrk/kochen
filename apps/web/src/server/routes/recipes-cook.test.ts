import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * The cook mark is a toggle. Taking it back must remove every cook event of the
 * viewer for the recipe, and the rating that needed a cook must go with it.
 * The rating goes first, so no rating row outlives its cook event.
 */

const recipeId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({
  statements: [] as string[],
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray) => {
      state.statements.push(strings.join(" ").replace(/\s+/g, " ").trim());
      return Promise.resolve([]);
    },
    {
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (value: unknown) => value,
    },
  );
  return { db: () => sql };
});

vi.mock("../auth", () => ({
  requireUser: async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
    c.set("user", { id: viewerId });
    await next();
  },
}));

vi.mock("../repo", () => ({
  RECIPE_SELECT: "select r.* from recipes r",
  commentsFor: async () => [],
  detailFor: async () => ({}),
  friendIdsOf: async () => [],
  mapFlat: (row: unknown) => row,
  requireRecipeRow: async () => ({ id: recipeId }),
  requireVisible: async () => ({ row: { id: recipeId }, access: { view: true } }),
  toSummaries: async () => [],
}));

vi.mock("../search-cache", () => ({ bumpSearchCache: () => undefined }));
vi.mock("../notify", () => ({ notify: async () => undefined }));

const { recipes } = await import("./recipes");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/recipes", recipes);

function uncook() {
  return app.fetch(
    new Request(`http://localhost/api/recipes/${recipeId}/cook`, { method: "DELETE" }),
  );
}

beforeEach(() => {
  state.statements = [];
});

describe("DELETE /api/recipes/:id/cook", () => {
  it("removes the rating and then the cook events of this person", async () => {
    const response = await uncook();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { state: string; count: number; lastCookedAt: string | null };
    };
    expect(body.data).toEqual({ state: "untested", count: 0, lastCookedAt: null });
    expect(state.statements).toHaveLength(2);
    expect(state.statements[0]).toContain("delete from ratings");
    expect(state.statements[1]).toContain("delete from cook_events");
  });
});
