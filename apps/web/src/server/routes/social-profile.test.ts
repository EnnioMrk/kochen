import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * A profile recipe list must match the recipe detail rule. A stranger sees
 * only member recipes, so a friends-only row cannot show and then fail to open.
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
  recipeSql: [] as string[],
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
  state.targetId = "11111111-1111-4111-8111-111111111111";
  state.friendIds = [];
  state.recipeSql = [];
});

describe("profile recipe visibility", () => {
  it("lists only member recipes for a non-friend", async () => {
    const response = await profile();
    expect(response.status).toBe(200);
    expect(state.recipeSql).toHaveLength(2);
    for (const text of state.recipeSql) {
      expect(text).toContain("r.visibility = 'members'");
      expect(text).not.toContain("visibility <> 'private'");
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
