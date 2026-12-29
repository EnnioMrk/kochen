import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * A profile recipe list must match the recipe detail rule. Every member sees
 * each non-private recipe, and only the owner sees a private recipe.
 */

const state = vi.hoisted(() => ({
  user: {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Anna",
    platformSub: "test-sub",
    role: "member",
  },
  targetId: "11111111-1111-4111-8111-111111111111",
  friendIds: [] as string[],
  friendRows: [] as Array<{ id: string; name: string; avatarUrl: string | null; deletedAt: Date | null }>,
  recipeSql: [] as string[],
  friendListSql: [] as string[],
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ..._values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      if (text.includes("from users where id")) {
        return Promise.resolve([
          {
            id: state.targetId,
            name: "Berta",
            avatarUrl: null,
            deletedAt: null,
            friendListVisible: false,
          },
        ]);
      }
      if (text.includes("from friendships f")) {
        state.friendListSql.push(text);
        return Promise.resolve(state.friendRows);
      }
      if (text.includes("from friendships") && text.includes("as id")) {
        return Promise.resolve(state.friendIds.map((id) => ({ id })));
      }
      if (text.includes("from friendships") && text.includes("requested_by")) {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    },
    {
      unsafe: (text: string) => {
        state.recipeSql.push(text);
        return Promise.resolve([]);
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

const { social } = await import("./social");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api", social);

function profile() {
  return app.fetch(new Request(`http://localhost/api/profiles/${state.targetId}`));
}

beforeEach(() => {
  state.user.role = "member";
  state.targetId = "11111111-1111-4111-8111-111111111111";
  state.friendIds = [];
  state.friendRows = [];
  state.recipeSql = [];
  state.friendListSql = [];
});

describe("profile recipe visibility", () => {
  it("lists every non-private recipe for a non-friend", async () => {
    const response = await profile();
    expect(response.status).toBe(200);
    expect(state.recipeSql).toHaveLength(2);
    for (const text of state.recipeSql) {
      expect(text).toContain("r.visibility <> 'private'");
    }
  });

  it("lists every non-private recipe for a friend", async () => {
    state.friendIds = [state.targetId];
    const response = await profile();
    expect(response.status).toBe(200);
    for (const text of state.recipeSql) {
      expect(text).toContain("r.visibility <> 'private'");
    }
  });

  it("lists private recipes for the owner", async () => {
    state.targetId = state.user.id;
    const response = await profile();
    expect(response.status).toBe(200);
    for (const text of state.recipeSql) {
      expect(text).not.toContain("r.visibility = 'members'");
      expect(text).not.toContain("r.visibility <> 'private'");
      expect(text).toContain("and true and");
    }
  });
});

describe("admin profile view through the default endpoint", () => {
  it("lets an admin see private recipes and a hidden friend list", async () => {
    state.user.role = "admin";
    state.friendRows = [
      { id: "33333333-3333-4333-8333-333333333333", name: "Clara", avatarUrl: null, deletedAt: null },
    ];
    const response = await profile();
    expect(response.status).toBe(200);
    const body = await response.json();
    for (const text of state.recipeSql) {
      expect(text).toContain("and true and");
      expect(text).not.toContain("r.visibility <> 'private'");
    }
    expect(state.friendListSql).toHaveLength(1);
    expect(body.data.friends).toEqual([
      { id: "33333333-3333-4333-8333-333333333333", name: "Clara", avatarUrl: null, deletedAt: null },
    ]);
  });

  it("lets an owner see private recipes and a hidden friend list", async () => {
    state.user.role = "owner";
    const response = await profile();
    expect(response.status).toBe(200);
    for (const text of state.recipeSql) {
      expect(text).toContain("and true and");
    }
    expect(state.friendListSql).toHaveLength(1);
  });

  it("keeps the hidden friend list and private recipes hidden from a member", async () => {
    state.friendRows = [
      { id: "33333333-3333-4333-8333-333333333333", name: "Clara", avatarUrl: null, deletedAt: null },
    ];
    const response = await profile();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(state.friendListSql).toHaveLength(0);
    expect(body.data.friends).toBeUndefined();
    for (const text of state.recipeSql) {
      expect(text).toContain("r.visibility <> 'private'");
    }
  });
});

describe("member cannot delete a person through a member route", () => {
  it("has no DELETE profile route", async () => {
    const response = await app.fetch(
      new Request(`http://localhost/api/profiles/${state.targetId}`, { method: "DELETE" }),
    );
    expect(response.status).toBe(404);
    expect(state.recipeSql).toHaveLength(0);
    expect(state.friendListSql).toHaveLength(0);
  });
});
