import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * The admin log route must pass every filter as a bound value and must hand
 * an older cursor back only when an older page exists.
 */

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  text: "",
  values: [] as unknown[],
  user: { id: "22222222-2222-4222-8222-222222222222", role: "admin" },
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (_strings: TemplateStringsArray, ...values: unknown[]) => {
      state.values = values;
      return Promise.resolve([]);
    },
    {
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (value: unknown) => value,
      unsafe: (text: string, values: unknown[]) => {
        state.text = text;
        state.values = values;
        return Promise.resolve(state.rows);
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
}));

const { admin } = await import("./admin");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/admin", admin);

const row = (id: number, message = "kaputt") => ({
  id: String(id),
  createdAt: new Date("2026-12-07T12:00:00Z"),
  level: "error",
  source: "web",
  code: "internal",
  ref: "AB12CD34",
  message,
  path: "/api/recipes",
  method: "GET",
  jobId: null,
  jobState: null,
  userName: "Anna Beispiel",
  detail: { stack: "Error: kaputt" },
});

function get(query = "") {
  return app.fetch(new Request(`http://localhost/api/admin/logs${query}`));
}

beforeEach(() => {
  state.rows = [];
  state.text = "";
  state.values = [];
  state.user = { id: "22222222-2222-4222-8222-222222222222", role: "admin" };
});

describe("GET /api/admin/logs", () => {
  it("returns the entries and the next cursor", async () => {
    state.rows = [row(5), row(4), row(3)];
    const response = await get("?limit=2");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      data: { items: Array<{ id: number }>; nextCursor: number | null };
    };
    expect(body.ok).toBe(true);
    expect(body.data.items.map((item) => item.id)).toEqual([5, 4]);
    expect(body.data.nextCursor).toBe(4);
  });

  it("reports no next page when the extra row is missing", async () => {
    state.rows = [row(5), row(4)];
    const body = (await (await get("?limit=2")).json()) as {
      data: { nextCursor: number | null };
    };
    expect(body.data.nextCursor).toBeNull();
  });

  it("binds the search and the filters", async () => {
    await get("?level=error&source=worker&q=kaputt&limit=10");
    expect(state.text).toContain("l.level = $1");
    expect(state.text).toContain("l.source = $2");
    expect(state.text).toContain("l.message ilike $3");
    expect(state.values).toEqual(["error", "worker", "%kaputt%", 11]);
  });

  it("refuses a member who is not an admin", async () => {
    state.user = { id: "22222222-2222-4222-8222-222222222222", role: "member" };
    const response = await get();
    expect(response.status).toBe(403);
    expect(state.text).toBe("");
  });
});
