import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * The name pair is the one field that must not half-save: a first name without
 * a last name would leave the account without a display name.
 */

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  calls: 0,
  user: {
    id: "22222222-2222-4222-8222-222222222222",
    platformSub: "test-sub",
    role: "member",
  },
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (_strings: TemplateStringsArray, ...values: unknown[]) => {
      state.calls += 1;
      state.values = values;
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

function patch(body: unknown) {
  return app.fetch(
    new Request("http://localhost/api/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  state.values = [];
  state.calls = 0;
});

describe("PATCH /api/me name", () => {
  it("rejects a first name without a last name", async () => {
    const response = await patch({ firstName: "Anna" });
    expect(response.status).toBe(400);
    expect(state.calls).toBe(0);
  });

  it("rejects a blank name", async () => {
    const response = await patch({ firstName: "   ", lastName: "Beispiel" });
    expect(response.status).toBe(400);
    expect(state.calls).toBe(0);
  });

  it("rejects a line break in a name", async () => {
    const response = await patch({ firstName: "Anna\nBeispiel", lastName: "Beispiel" });
    expect(response.status).toBe(400);
    expect(state.calls).toBe(0);
  });

  it("stores the trimmed pair as the display name", async () => {
    const response = await patch({ firstName: "  Anna ", lastName: " Beispiel  " });
    expect(response.status).toBe(200);
    expect(state.calls).toBe(1);
    expect(state.values).toContain("Anna");
    expect(state.values).toContain("Beispiel");
    expect(state.values).toContain("Anna Beispiel");
  });
});
