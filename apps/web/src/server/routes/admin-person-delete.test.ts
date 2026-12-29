import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * The admin delete route soft-deletes one account, closes its access and
 * caches, and only admins and owners can reach it.
 */

type Target = {
  id: string;
  role: "member" | "admin" | "owner";
  platformSub: string;
  name: string;
  email: string | null;
  createdAt: Date;
  deleted: boolean;
};

const state = vi.hoisted(() => ({
  user: { id: "22222222-2222-4222-8222-222222222222", role: "admin" },
  target: null as Target | null,
  otherOwners: 0,
  recipeCount: 0,
  calls: [] as Array<{ text: string; values: unknown[] }>,
  unsafe: [] as Array<{ text: string; values: unknown[] }>,
  forgotUsers: [] as string[],
  forgotGrants: [] as string[],
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      state.calls.push({ text, values });
      if (text.includes("from users") && text.includes("for update")) {
        const target = state.target;
        return Promise.resolve(
          target && !target.deleted
            ? [{ id: target.id, role: target.role, platformSub: target.platformSub }]
            : [],
        );
      }
      if (
        text.includes("select id from users") &&
        text.includes("where id =") &&
        text.includes("deleted_at is null")
      ) {
        const target = state.target;
        return Promise.resolve(
          target && !target.deleted ? [{ id: target.id }] : [],
        );
      }
      if (text.includes("update recipes") && text.includes("deleted_at = now()")) {
        return Promise.resolve(
          Array.from({ length: state.recipeCount }, (_, index) => ({ id: `recipe-${index}` })),
        );
      }
      if (text.includes("count(*)::int as count") && text.includes("role = 'owner'")) {
        return Promise.resolve([{ count: state.otherOwners }]);
      }
      if (text.includes("update users") && text.includes("deleted_at = now()")) {
        if (state.target) state.target.deleted = true;
        return Promise.resolve(state.target ? [{ id: state.target.id }] : []);
      }
      if (text.includes("count(*)::int as total")) {
        const active = state.target && !state.target.deleted ? [state.target] : [];
        return Promise.resolve([{ total: active.length }]);
      }
      if (text.includes("from users u") && text.includes("order by u.created_at")) {
        const active = state.target && !state.target.deleted ? [state.target] : [];
        return Promise.resolve(
          active.map((person) => ({
            id: person.id,
            name: person.name,
            email: person.email,
            role: person.role,
            avatarUrl: null,
            createdAt: person.createdAt,
          })),
        );
      }
      return Promise.resolve([]);
    },
    {
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (value: unknown) => value,
      unsafe: (text: string, values: unknown[]) => {
        state.unsafe.push({ text, values });
        return Promise.resolve([]);
      },
    },
  );
  return { db: () => sql, writeLog: async () => {} };
});

vi.mock("../auth", () => ({
  requireUser: async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
    c.set("user", state.user);
    await next();
  },
  forgetInviteGrant: (sub: string) => state.forgotGrants.push(sub),
}));

vi.mock("../user-cache", () => ({
  forgetUser: (sub: string) => state.forgotUsers.push(sub),
}));

const { admin } = await import("./admin");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/admin", admin);

const targetId = "11111111-1111-4111-8111-111111111111";

function target(overrides: Partial<Target> = {}): Target {
  return {
    id: targetId,
    role: "member",
    platformSub: "55555555-5555-4555-8555-555555555555",
    name: "Berta",
    email: "berta@example.test",
    createdAt: new Date("2026-12-01T12:00:00Z"),
    deleted: false,
    ...overrides,
  };
}

function remove(id = targetId) {
  return app.fetch(new Request(`http://localhost/api/admin/people/${id}`, { method: "DELETE" }));
}

function listPeople() {
  return app.fetch(new Request("http://localhost/api/admin/people"));
}

function deleteRecipes(id = targetId) {
  return app.fetch(
    new Request(`http://localhost/api/admin/people/${id}/recipes/delete`, { method: "POST" }),
  );
}

beforeEach(() => {
  state.user = { id: "22222222-2222-4222-8222-222222222222", role: "admin" };
  state.target = target();
  state.otherOwners = 0;
  state.recipeCount = 0;
  state.calls = [];
  state.unsafe = [];
  state.forgotUsers = [];
  state.forgotGrants = [];
});

describe("DELETE /api/admin/people/:id", () => {
  it("lets an admin delete a member, closes access and removes them from the list", async () => {
    const response = await remove();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { deleted: true, id: targetId } });

    const update = state.calls.find((call) => call.text.includes("update users"));
    expect(update).toBeDefined();
    expect(update!.text).toContain("set deleted_at = now()");
    expect(update!.values).toContain(targetId);

    const grant = state.calls.find((call) => call.text.includes("update access_grants"));
    expect(grant).toBeDefined();
    expect(grant!.text).toContain("set revoked_at = now()");
    expect(grant!.values).toContain("55555555-5555-4555-8555-555555555555");

    const invites = state.calls.find((call) => call.text.includes("update access_invites"));
    expect(invites).toBeDefined();
    expect(invites!.values).toContain(targetId);

    expect(state.forgotUsers).toContain("55555555-5555-4555-8555-555555555555");
    expect(state.forgotGrants).toContain("55555555-5555-4555-8555-555555555555");

    const list = await listPeople();
    expect(list.status).toBe(200);
    const body = await list.json();
    expect(body.data.items).toEqual([]);
    expect(body.data.total).toBe(0);
  });

  it("lets an owner delete a member", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "owner" };
    const response = await remove();
    expect(response.status).toBe(200);
  });

  it("refuses a member with 403 and runs no query", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "member" };
    const response = await remove();
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.code).toBe("forbidden");
    expect(state.calls).toHaveLength(0);
    expect(state.unsafe).toHaveLength(0);
    expect(state.forgotUsers).toHaveLength(0);
  });

  it("refuses to delete the own account without a query", async () => {
    state.user = { id: targetId, role: "admin" };
    const response = await remove();
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe("validation_failed");
    expect(state.calls).toHaveLength(0);
  });

  it("returns 404 for a missing or already deleted person", async () => {
    state.target = null;
    const missing = await remove();
    expect(missing.status).toBe(404);

    state.target = target({ deleted: true });
    const deleted = await remove();
    expect(deleted.status).toBe(404);
  });

  it("returns 400 for a malformed id without a query", async () => {
    const response = await remove("not-a-uuid");
    expect(response.status).toBe(400);
    expect(state.calls).toHaveLength(0);
  });

  it("refuses to delete the last active owner", async () => {
    state.target = target({ role: "owner" });
    state.otherOwners = 0;
    const response = await remove();
    expect(response.status).toBe(409);
    expect(state.calls.find((call) => call.text.includes("update users"))).toBeUndefined();
  });

  it("lets an owner delete another owner when one owner stays", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "owner" };
    state.target = target({ role: "owner" });
    state.otherOwners = 1;
    const response = await remove();
    expect(response.status).toBe(200);
  });
});

describe("POST /api/admin/people/:id/recipes/delete", () => {
  it("soft-deletes all active recipes of the person and keeps the account", async () => {
    state.recipeCount = 3;
    const before = state.target!.createdAt;
    const response = await deleteRecipes();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      data: { deleted: 3, id: targetId },
    });

    const update = state.calls.find((call) => call.text.includes("update recipes"));
    expect(update).toBeDefined();
    expect(update!.text).toContain("set deleted_at = now(), archived_at = now()");
    expect(update!.text).toContain("where owner_id =");
    expect(update!.text).toContain("deleted_at is null");
    expect(update!.values).toEqual([targetId]);

    const accountUpdate = state.calls.find((call) => call.text.includes("update users"));
    expect(accountUpdate).toBeUndefined();
    expect(state.target).not.toBeNull();
    expect(state.target!.deleted).toBe(false);
    expect(state.target!.createdAt).toEqual(before);
  });

  it("lets an owner delete the recipes of a person", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "owner" };
    state.recipeCount = 1;
    const response = await deleteRecipes();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { deleted: 1 } });
  });

  it("refuses a member with 403 and runs no query", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "member" };
    const response = await deleteRecipes();
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("forbidden");
    expect(state.calls).toHaveLength(0);
  });

  it("returns 404 for a missing or deleted person", async () => {
    state.target = null;
    const missing = await deleteRecipes();
    expect(missing.status).toBe(404);

    state.target = target({ deleted: true });
    const deleted = await deleteRecipes();
    expect(deleted.status).toBe(404);
    expect(state.calls.find((call) => call.text.includes("update recipes"))).toBeUndefined();
  });

  it("returns 400 for a malformed id without a query", async () => {
    const response = await deleteRecipes("not-a-uuid");
    expect(response.status).toBe(400);
    expect(state.calls).toHaveLength(0);
  });
});
