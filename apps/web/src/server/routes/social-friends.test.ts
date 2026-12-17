import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * A profile page sends a direct friend request. It must refuse itself and a
 * missing target, keep an existing accepted friendship, and notify the target
 * only when the request is pending from the sender.
 */

const state = vi.hoisted(() => ({
  user: {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Anna",
    platformSub: "test-sub",
    role: "member",
  },
  targetExists: true,
  friendshipRow: { status: "pending", requestedBy: "22222222-2222-4222-8222-222222222222" } as {
    status: string;
    requestedBy: string;
  },
  notifications: [] as unknown[],
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      if (text.includes("select id from users")) {
        return Promise.resolve(state.targetExists ? [{ id: values[0] }] : []);
      }
      if (text.includes("insert into friendships")) {
        return Promise.resolve([state.friendshipRow]);
      }
      if (text.includes("insert into notifications")) {
        state.notifications.push(values);
        return Promise.resolve([]);
      }
      if (text.includes("from app_settings")) {
        return Promise.resolve([{ value: true }]);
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

const targetId = "33333333-3333-4333-8333-333333333333";

function request(userId: unknown) {
  return app.fetch(
    new Request("http://localhost/api/friends/requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId }),
    }),
  );
}

beforeEach(() => {
  state.targetExists = true;
  state.friendshipRow = { status: "pending", requestedBy: state.user.id };
  state.notifications = [];
});

describe("POST /api/friends/requests", () => {
  it("rejects a request to yourself", async () => {
    const response = await request(state.user.id);
    expect(response.status).toBe(400);
    expect(state.notifications).toHaveLength(0);
  });

  it("rejects a missing or deleted target", async () => {
    state.targetExists = false;
    const response = await request(targetId);
    expect(response.status).toBe(404);
    expect(state.notifications).toHaveLength(0);
  });

  it("creates a pending request and notifies the target", async () => {
    const response = await request(targetId);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ok: true, data: { status: "pending" } });
    expect(state.notifications).toHaveLength(1);
  });

  it("keeps an accepted friendship without a notification", async () => {
    state.friendshipRow = { status: "accepted", requestedBy: state.user.id };
    const response = await request(targetId);
    expect(await response.json()).toMatchObject({ ok: true, data: { status: "accepted" } });
    expect(state.notifications).toHaveLength(0);
  });

  it("does not notify when the other person already asked", async () => {
    state.friendshipRow = { status: "pending", requestedBy: targetId };
    const response = await request(targetId);
    expect(await response.json()).toMatchObject({ ok: true, data: { status: "pending" } });
    expect(state.notifications).toHaveLength(0);
  });
});
