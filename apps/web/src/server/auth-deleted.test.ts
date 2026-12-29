import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { forgetUser, rememberUser } from "./user-cache";

/**
 * A deleted account is locked out: a cached row with deletedAt and a fresh
 * row with deletedAt both fail at the member guard.
 */

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  calls: 0,
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (_strings: TemplateStringsArray) => {
      state.calls += 1;
      return Promise.resolve(state.rows);
    },
    { json: (value: unknown) => value },
  );
  return { db: () => sql };
});

process.env.NODE_ENV = "test";
process.env.DEV_AUTH = "true";

const { requireUser, devToken } = await import("./auth");
const { errorResponse } = await import("./errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.use("*", requireUser);
app.get("/", (c) => c.json({ ok: true }));

function userRow(deletedAt: string | null) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    platformSub: "deleted-sub",
    email: "deleted@example.test",
    name: "",
    firstName: "",
    lastName: "",
    role: "member",
    avatarUrl: null,
    friendListVisible: true,
    cookingView: "steps",
    tutorialDone: false,
    theme: null,
    deletedAt,
  };
}

function request() {
  return app.fetch(
    new Request("http://localhost/", {
      headers: { authorization: `Bearer ${devToken("deleted-sub", "deleted@example.test")}` },
    }),
  );
}

beforeEach(() => {
  state.rows = [];
  state.calls = 0;
  forgetUser("deleted-sub");
});

afterEach(() => {
  forgetUser("deleted-sub");
});

describe("deleted account session", () => {
  it("refuses a fresh deleted row with 403 not_member", async () => {
    state.rows = [userRow(new Date().toISOString())];
    const response = await request();
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.code).toBe("not_member");
  });

  it("refuses a cached deleted row without a query", async () => {
    rememberUser("deleted-sub", userRow(new Date().toISOString()) as never);
    const response = await request();
    expect(response.status).toBe(403);
    expect(state.calls).toBe(0);
  });

  it("still accepts an active account", async () => {
    state.rows = [userRow(null)];
    const response = await request();
    expect(response.status).toBe(200);
  });
});
