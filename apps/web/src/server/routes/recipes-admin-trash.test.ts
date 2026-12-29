import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * Admins and owners can delete and restore any recipe. Members keep control
 * of their own recipes only, and their trash stays private.
 */

const recipeId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";
const adminId = "33333333-3333-4333-8333-333333333333";

const state = vi.hoisted(() => ({
  user: { id: "33333333-3333-4333-8333-333333333333", role: "admin", name: "Admin" },
  row: {
    id: "11111111-1111-4111-8111-111111111111",
    ownerId: "22222222-2222-4222-8222-222222222222",
    visibility: "members",
  },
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
      unsafe: async (text: string, values: unknown[] = []) => {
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
    c.set("user", state.user);
    await next();
  },
}));

vi.mock("../repo", () => ({
  RECIPE_SELECT: "select r.* from recipes r",
  accessForRecipe: async () => ({ view: true, comment: true, edit: true, share: true }),
  commentsFor: async () => [],
  detailFor: async () => ({}),
  friendIdsOf: async () => [],
  mapFlat: (row: unknown) => row,
  requireRecipeRow: async () => state.row,
  requireVisible: async () => ({ row: state.row, access: { view: true } }),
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
  state.user = { id: adminId, role: "admin", name: "Admin" };
  state.row = { id: recipeId, ownerId, visibility: "members" };
  state.statements = [];
  state.values = [];
  state.unsafe = [];
});

describe("recipe delete and restore", () => {
  it("lets an admin soft-delete another user's recipe", async () => {
    const response = await request(`/api/recipes/${recipeId}`, { method: "DELETE" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, data: { deleted: true } });
    expect(state.statements[0]).toContain("update recipes set deleted_at = now(), archived_at = now()");
    expect(state.values[0]).toEqual([recipeId]);

    const list = await request("/api/recipes");
    expect(list.status).toBe(200);
    expect(state.unsafe[0]?.text).toContain("r.deleted_at is null");
  });

  it("lets an admin restore another user's recipe from the trash", async () => {
    const response = await request(`/api/recipes/${recipeId}/restore`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(state.statements[0]).toContain(
      "update recipes set archived_at = null, deleted_at = null",
    );
    expect(state.values[0]).toEqual([recipeId]);
  });

  it("keeps owner delete and restore unchanged", async () => {
    state.user = { id: ownerId, role: "member", name: "Owner" };

    const removed = await request(`/api/recipes/${recipeId}`, { method: "DELETE" });
    expect(removed.status).toBe(200);

    const restored = await request(`/api/recipes/${recipeId}/restore`, { method: "POST" });
    expect(restored.status).toBe(200);
    expect(state.statements).toHaveLength(2);
  });

  it("refuses delete and restore for a member who does not own the recipe", async () => {
    state.user = { id: adminId, role: "member", name: "Mitglied" };

    const removed = await request(`/api/recipes/${recipeId}`, { method: "DELETE" });
    expect(removed.status).toBe(403);
    const removedBody = await removed.json();
    expect(removedBody.ok).toBe(false);
    expect(String(removedBody.error)).toContain("Berechtigung");
    expect(state.statements).toHaveLength(0);

    const restored = await request(`/api/recipes/${recipeId}/restore`, { method: "POST" });
    expect(restored.status).toBe(403);
    expect(state.statements).toHaveLength(0);
  });
});

describe("trash list", () => {
  it("shows only the member's own deleted recipes to a non-admin", async () => {
    state.user = { id: adminId, role: "member", name: "Mitglied" };

    const response = await request("/api/recipes/trash");
    expect(response.status).toBe(200);
    expect(state.unsafe[0]?.text).toContain("r.owner_id = $1 and r.deleted_at is not null");
    expect(state.unsafe[0]?.values).toEqual([adminId]);
  });

  it("shows every deleted recipe to an admin", async () => {
    const response = await request("/api/recipes/trash");
    expect(response.status).toBe(200);
    const query = state.unsafe[0]?.text ?? "";
    expect(query).toContain("r.deleted_at is not null");
    expect(query).not.toContain("r.owner_id =");
    expect(state.unsafe[0]?.values).toEqual([]);
  });

  it("shows every deleted recipe to an owner", async () => {
    state.user = { id: adminId, role: "owner", name: "Betreiber" };

    const response = await request("/api/recipes/trash");
    expect(response.status).toBe(200);
    const query = state.unsafe[0]?.text ?? "";
    expect(query).toContain("r.deleted_at is not null");
    expect(query).not.toContain("r.owner_id =");
  });
});
