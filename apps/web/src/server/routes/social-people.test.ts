import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * People search finds accounts by name, excludes the caller and deleted
 * accounts, and returns enough state to show the friend button.
 */

const state = vi.hoisted(() => ({
  user: {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Anna",
    platformSub: "test-sub",
    role: "member",
  },
  queries: [] as string[],
  values: [] as unknown[][],
  rows: [] as Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
    deletedAt: Date | null;
    relationStatus: string | null;
  }>,
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      if (text.includes("from users u")) {
        state.queries.push(text);
        state.values.push(values);
        return Promise.resolve(state.rows);
      }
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
    c.set("user", state.user);
    await next();
  },
}));

const { social } = await import("./social");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api", social);

function search(q: string) {
  return app.fetch(new Request(`http://localhost/api/people/search?q=${encodeURIComponent(q)}`));
}

beforeEach(() => {
  state.user.id = "22222222-2222-4222-8222-222222222222";
  state.queries = [];
  state.values = [];
  state.rows = [];
});

describe("GET /api/people/search", () => {
  it("returns an empty list for a query shorter than two characters", async () => {
    const response = await search("a");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { people: [] } });
    expect(state.queries).toHaveLength(0);
  });

  it("rejects an overly long query", async () => {
    const response = await search("a".repeat(81));
    expect(response.status).toBe(400);
    expect(state.queries).toHaveLength(0);
  });

  it("returns public people with their relation state", async () => {
    state.rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Anna Berta",
        avatarUrl: "https://example.test/a.jpg",
        deletedAt: null,
        relationStatus: "accepted",
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Anton",
        avatarUrl: null,
        deletedAt: null,
        relationStatus: "pending",
      },
      {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Andi",
        avatarUrl: null,
        deletedAt: null,
        relationStatus: null,
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        name: "Alex",
        avatarUrl: null,
        deletedAt: null,
        relationStatus: "denied",
      },
    ];

    const response = await search("an");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      ok: true,
      data: {
        people: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Anna Berta",
            avatarUrl: "https://example.test/a.jpg",
            deletedAt: null,
            relation: "friend",
          },
          {
            id: "33333333-3333-4333-8333-333333333333",
            name: "Anton",
            avatarUrl: null,
            deletedAt: null,
            relation: "pending",
          },
          {
            id: "44444444-4444-4444-8444-444444444444",
            name: "Andi",
            avatarUrl: null,
            deletedAt: null,
            relation: "none",
          },
          {
            id: "55555555-5555-4555-8555-555555555555",
            name: "Alex",
            avatarUrl: null,
            deletedAt: null,
            relation: "none",
          },
        ],
      },
    });
    expect(JSON.stringify(body)).not.toContain("email");
    expect(state.queries).toHaveLength(1);
    const query = state.queries[0]!;
    expect(query).toContain("u.deleted_at is null");
    expect(query).toContain("u.id <>");
    expect(query).toContain("ilike");
    expect(query).toContain("limit 20");
  });

  it("passes an escaped partial match pattern", async () => {
    const response = await search("50%_a");
    expect(response.status).toBe(200);
    const values = state.values[0]!;
    expect(values).toContain("%50\\%\\_a%");
    expect(values).toContain("50\\%\\_a%");
  });

  it("rate-limits repeated searches", async () => {
    state.user.id = "66666666-6666-4666-8666-666666666666";
    for (let index = 0; index < 60; index += 1) {
      const response = await search("an");
      expect(response.status).toBe(200);
    }
    const blocked = await search("an");
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ ok: false, code: "rate_limited" });
  });
});
