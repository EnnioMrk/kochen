import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * The admin people list is admin-only, hides deleted accounts, filters by
 * name or email, and binds every input value.
 */

const state = vi.hoisted(() => ({
  user: { id: "22222222-2222-4222-8222-222222222222", role: "admin" },
  count: 0,
  rows: [] as unknown[],
  calls: [] as Array<{ text: string; values: unknown[] }>,
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      state.calls.push({ text, values });
      if (text.includes("count(*)")) return Promise.resolve([{ total: state.count }]);
      return Promise.resolve(state.rows);
    },
    {
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (value: unknown) => value,
      unsafe: () => Promise.resolve([]),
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

function get(query = "") {
  return app.fetch(new Request(`http://localhost/api/admin/people${query}`));
}

function revokeInvited(sub: string) {
  return app.fetch(
    new Request(`http://localhost/api/admin/invited-access/${encodeURIComponent(sub)}`, { method: "DELETE" }),
  );
}

const person = (index: number) => ({
  id: `11111111-1111-4111-8111-11111111111${index}`,
  name: `Anna ${index}`,
  email: `anna${index}@example.test`,
  role: "member",
  avatarUrl: null,
  createdAt: new Date(`2026-12-0${index}T12:00:00Z`),
});

beforeEach(() => {
  state.user = { id: "22222222-2222-4222-8222-222222222222", role: "admin" };
  state.count = 0;
  state.rows = [];
  state.calls = [];
});

describe("GET /api/admin/people", () => {
  it("returns people with email, role and joined date", async () => {
    state.count = 1;
    state.rows = [person(1)];
    const response = await get();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      ok: true,
      data: {
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Anna 1",
            email: "anna1@example.test",
            role: "member",
            avatarUrl: null,
            createdAt: "2026-12-01T12:00:00.000Z",
          },
        ],
        total: 1,
        limit: 100,
        offset: 0,
        nextOffset: null,
      },
    });
    for (const call of state.calls) {
      expect(call.text).toContain("u.deleted_at is null");
    }
  });

  it("allows an owner", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "owner" };
    const response = await get();
    expect(response.status).toBe(200);
  });

  it("refuses a member and runs no query", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "member" };
    const response = await get();
    expect(response.status).toBe(403);
    expect(state.calls).toHaveLength(0);
  });

  it("searches name, first/last name and email with an escaped bound pattern", async () => {
    state.count = 0;
    const response = await get("?q=50%25_a");
    expect(response.status).toBe(200);
    const listCall = state.calls.find((call) => call.text.includes("order by"));
    expect(listCall).toBeDefined();
    expect(listCall!.text).toContain("u.name ilike");
    expect(listCall!.text).toContain("u.first_name ilike");
    expect(listCall!.text).toContain("u.last_name ilike");
    expect(listCall!.text).toContain("u.email ilike");
    expect(listCall!.text).toContain("escape '\\'");
    expect(listCall!.values).toContain("%50\\%\\_a%");
    expect(listCall!.values).toContain(true);
  });

  it("binds a query that looks like SQL injection", async () => {
    const injection = "' or 1=1; drop table users; --";
    const response = await get(`?q=${encodeURIComponent(injection)}`);
    expect(response.status).toBe(200);
    for (const call of state.calls) {
      expect(call.text).not.toContain(injection);
      expect(call.text).not.toContain("drop table");
      expect(call.values).toContain(`%${injection}%`);
    }
  });

  it("rejects an overly long query without a database call", async () => {
    const response = await get(`?q=${"a".repeat(81)}`);
    expect(response.status).toBe(400);
    expect(state.calls).toHaveLength(0);
  });

  it("paginates with limit and offset and reports nextOffset", async () => {
    state.count = 3;
    state.rows = [person(3), person(2), person(1)];
    const response = await get("?limit=2&offset=0");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.items).toHaveLength(2);
    expect(body.data.total).toBe(3);
    expect(body.data.limit).toBe(2);
    expect(body.data.nextOffset).toBe(2);
    const listCall = state.calls.find((call) => call.text.includes("order by"));
    expect(listCall!.values).toContain(3);
    expect(listCall!.values).toContain(0);
  });

  it("clamps a bad limit and offset", async () => {
    state.rows = [];
    const response = await get("?limit=9999&offset=-5");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.limit).toBe(200);
    expect(body.data.offset).toBe(0);
  });
});

describe("DELETE /api/admin/invited-access/:sub", () => {
  const sub = "55555555-5555-4555-8555-555555555555";

  it("lets an admin revoke an invited grant", async () => {
    state.rows = [{ platformSub: sub }];
    const response = await revokeInvited(sub);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { revoked: true } });
    const update = state.calls.find((call) => call.text.includes("update access_grants"));
    expect(update).toBeDefined();
    expect(update!.text).toContain("set revoked_at = now()");
    expect(update!.values).toContain(sub);
  });

  it("lets an owner revoke an invited grant", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "owner" };
    state.rows = [{ platformSub: sub }];
    const response = await revokeInvited(sub);
    expect(response.status).toBe(200);
  });

  it("refuses a member and runs no query", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "member" };
    const response = await revokeInvited(sub);
    expect(response.status).toBe(403);
    expect(state.calls).toHaveLength(0);
  });
});
