import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * The admin person view is admin-only and shows the full profile: private
 * recipes and the friend list appear even when the person hides them.
 */

const state = vi.hoisted(() => ({
  user: { id: "22222222-2222-4222-8222-222222222222", role: "admin" },
  personRows: [] as unknown[],
  friendRows: [] as unknown[],
  relation: [] as unknown[],
  unsafe: [] as Array<{ text: string; values: unknown[] }>,
  calls: [] as Array<{ text: string; values: unknown[] }>,
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      state.calls.push({ text, values });
      if (text.includes("from users") && text.includes("where id")) {
        return Promise.resolve(state.personRows);
      }
      if (text.includes("from friendships f")) {
        return Promise.resolve(state.friendRows);
      }
      if (text.includes("select status from friendships")) {
        return Promise.resolve(state.relation);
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
  forgetInviteGrant: () => {},
}));

const { admin } = await import("./admin");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/admin", admin);

const targetId = "11111111-1111-4111-8111-111111111111";

function person() {
  return {
    id: targetId,
    name: "Berta",
    email: "berta@example.test",
    role: "member",
    avatarUrl: null,
    createdAt: new Date("2026-12-01T12:00:00Z"),
    deletedAt: null,
    friendListVisible: false,
  };
}

function get(id = targetId) {
  return app.fetch(new Request(`http://localhost/api/admin/people/${id}`));
}

beforeEach(() => {
  state.user = { id: "22222222-2222-4222-8222-222222222222", role: "admin" };
  state.personRows = [];
  state.friendRows = [];
  state.relation = [];
  state.unsafe = [];
  state.calls = [];
});

describe("GET /api/admin/people/:id", () => {
  it("shows the full profile to an admin, including hidden friends and private recipes", async () => {
    state.personRows = [person()];
    state.friendRows = [
      { id: "33333333-3333-4333-8333-333333333333", name: "Clara", avatarUrl: null, deletedAt: null },
    ];
    const response = await get();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data.person).toEqual({
      id: targetId,
      name: "Berta",
      email: "berta@example.test",
      role: "member",
      avatarUrl: null,
      createdAt: "2026-12-01T12:00:00.000Z",
    });
    expect(body.data.profile.user).toEqual({
      id: targetId,
      name: "Berta",
      avatarUrl: null,
      deletedAt: null,
    });
    expect(body.data.profile.friendListVisible).toBe(false);
    expect(body.data.profile.friends).toEqual([
      {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Clara",
        avatarUrl: null,
        deletedAt: null,
      },
    ]);
    expect(state.unsafe).toHaveLength(2);
    for (const call of state.unsafe) {
      expect(call.text).not.toContain("visibility <>");
      expect(call.text).not.toContain("visibility =");
      expect(call.text).not.toContain("visibility in");
      expect(call.values).toContain(targetId);
    }
  });

  it("allows an owner", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "owner" };
    state.personRows = [person()];
    const response = await get();
    expect(response.status).toBe(200);
  });

  it("refuses a member and runs no query", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "member" };
    state.personRows = [person()];
    const response = await get();
    expect(response.status).toBe(403);
    expect(state.calls).toHaveLength(0);
    expect(state.unsafe).toHaveLength(0);
  });

  it("returns 404 for a missing or deleted person", async () => {
    state.personRows = [];
    const response = await get();
    expect(response.status).toBe(404);
    expect(state.unsafe).toHaveLength(0);
  });

  it("rejects a malformed id without a query", async () => {
    const response = await get("not-a-uuid");
    expect(response.status).toBe(400);
    expect(state.calls).toHaveLength(0);
  });
});
