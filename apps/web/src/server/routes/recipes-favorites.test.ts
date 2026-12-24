import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * Favorites are per member and only visible recipes count. Entdecken lists
 * friends' recipes and never the wider set a profile may show.
 */

const recipeId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const friendId = "33333333-3333-4333-8333-333333333333";

const state = vi.hoisted(() => ({
  statements: [] as string[],
  values: [] as unknown[][],
  unsafe: [] as { text: string; values: unknown[] }[],
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      state.statements.push(strings.join(" ").replace(/\s+/g, " ").trim());
      state.values.push(values);
      return Promise.resolve([]);
    },
    {
      unsafe: async (text: string, values: unknown[]) => {
        state.unsafe.push({ text: text.replace(/\s+/g, " ").trim(), values });
        return [];
      },
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (value: unknown) => value,
    },
  );
  return { db: () => sql };
});

vi.mock("../auth", () => ({
  requireUser: async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
    c.set("user", { id: viewerId, name: "Ich" });
    await next();
  },
}));

vi.mock("../repo", () => ({
  RECIPE_SELECT: "select r.* from recipes r",
  commentsFor: async () => [],
  detailFor: async () => ({}),
  friendIdsOf: async () => [friendId],
  mapFlat: (row: unknown) => row,
  requireRecipeRow: async () => ({ id: recipeId, ownerId: friendId, visibility: "members" }),
  requireVisible: async () => ({ row: { id: recipeId }, access: { view: true } }),
  sharedDetail: async () => ({}),
  toSummaries: async () => [],
}));

vi.mock("../search-cache", () => ({ bumpSearchCache: () => undefined }));
vi.mock("../notify", () => ({ notify: async () => undefined }));

const { recipes } = await import("./recipes");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/recipes", recipes);

function request(path: string, init: RequestInit = {}) {
  return app.fetch(new Request(`http://localhost${path}`, init));
}

beforeEach(() => {
  state.statements = [];
  state.values = [];
  state.unsafe = [];
});

describe("favorites routes", () => {
  it("marks a visible recipe as a favorite and removes the mark again", async () => {
    const added = await request(`/api/recipes/${recipeId}/favorite`, { method: "POST" });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ ok: true, data: { favorited: true } });
    expect(state.statements[0]).toContain("insert into recipe_favorites");
    expect(state.values[0]).toEqual([viewerId, recipeId]);

    const removed = await request(`/api/recipes/${recipeId}/favorite`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toMatchObject({ ok: true, data: { favorited: false } });
    expect(state.statements[1]).toContain("delete from recipe_favorites");
  });

  it("lists all favorites of the viewer", async () => {
    const response = await request("/api/recipes/favorites");
    expect(response.status).toBe(200);
    const query = state.unsafe[0]?.text ?? "";
    expect(query).toContain("from recipe_favorites");
    expect(query).toContain("r.owner_id = $1::uuid or r.visibility <> 'private'");
    expect(state.unsafe[0]?.values).toEqual([viewerId]);
  });

  it("also exposes favorites as a list scope", async () => {
    const response = await request("/api/recipes?scope=favorites");
    expect(response.status).toBe(200);
    const query = state.unsafe[0]?.text ?? "";
    expect(query).toContain("from recipe_favorites");
    expect(state.unsafe[0]?.values).toContain(viewerId);
  });
});

describe("Entdecken list scope", () => {
  it("shows only friends' non-private recipes", async () => {
    const response = await request("/api/recipes?scope=all");
    expect(response.status).toBe(200);
    const query = state.unsafe[0]?.text ?? "";
    const values = state.unsafe[0]?.values ?? [];
    expect(query).toContain("r.owner_id = any(");
    expect(query).toContain("r.visibility <> 'private'");
    expect(
      values.some((value) => (Array.isArray(value) ? value.includes(friendId) : value === friendId)),
    ).toBe(true);
    expect(values).not.toContain(viewerId);
    expect(values.some((value) => Array.isArray(value) && value.includes(viewerId))).toBe(false);
  });
});
