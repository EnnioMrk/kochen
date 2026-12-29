import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * Redeem is the one route that needs no grant. It must refuse an unknown or
 * spent code, must refuse the creator's own code, and must write the grant
 * exactly once.
 */

const state = vi.hoisted(() => ({
  claims: {
    sub: "22222222-2222-4222-8222-222222222222",
    email: "anna@example.com",
    projects: [] as string[],
    role: "member",
  },
  platformGrant: false,
  existingGrant: false,
  invite: null as null | {
    id: string;
    creatorId: string;
    creatorSub: string;
    usedAt: Date | null;
    usedBySub: string | null;
    expiresAt: Date;
    revokedAt: Date | null;
  },
  reserved: true,
  grants: 0,
  calls: [] as string[],
}));

vi.mock("../auth", () => ({
  requireUser: async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
    c.set("user", { id: "creator" });
    await next();
  },
  verifyToken: async () => state.claims,
  hasGrant: () => state.platformGrant,
  forgetInviteGrant: () => undefined,
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray) => {
      const text = strings.join(" ").replace(/\s+/g, " ");
      state.calls.push(text);
      if (text.includes("from access_invites i")) {
        return Promise.resolve(state.invite ? [state.invite] : []);
      }
      if (text.includes("from access_grants")) {
        return Promise.resolve(state.existingGrant ? [{ one: 1 }] : []);
      }
      if (text.includes("update access_invites") && text.includes("used_at = now()")) {
        return Promise.resolve(state.reserved ? [{ id: state.invite?.id }] : []);
      }
      if (text.includes("insert into access_grants")) {
        state.grants += 1;
        return Promise.resolve([]);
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

const { accessInviteOpen, accessInvites } = await import("./access-invites");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/access-invites", accessInviteOpen);
app.route("/api/access-invites", accessInvites);

function redeem(body: unknown, token = "a-token") {
  return app.fetch(
    new Request("http://localhost/api/access-invites/redeem", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

const invite = {
  id: "33333333-3333-4333-8333-333333333333",
  creatorId: "44444444-4444-4444-8444-444444444444",
  creatorSub: "55555555-5555-4555-8555-555555555555",
  usedAt: null,
  usedBySub: null,
  expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
  revokedAt: null,
};

beforeEach(() => {
  state.claims = {
    sub: "22222222-2222-4222-8222-222222222222",
    email: "anna@example.com",
    projects: [],
    role: "member",
  };
  state.platformGrant = false;
  state.existingGrant = false;
  state.invite = { ...invite };
  state.reserved = true;
  state.grants = 0;
  state.calls = [];
});

describe("POST /api/access-invites/redeem", () => {
  it("needs a token", async () => {
    const response = await redeem({ code: "ABCD-2345" }, "");
    expect(response.status).toBe(401);
  });

  it("rejects a code of the wrong shape", async () => {
    const response = await redeem({ code: "ABC" });
    expect(response.status).toBe(400);
  });

  it("reports an unknown code", async () => {
    state.invite = null;
    const response = await redeem({ code: "ABCD-2345" });
    expect(response.status).toBe(404);
  });

  it("does not spend the creator's own code", async () => {
    state.invite = { ...invite, creatorSub: state.claims.sub };
    const response = await redeem({ code: "ABCD-2345" });
    expect(response.status).toBe(400);
    expect(state.grants).toBe(0);
  });

  it("does not spend a code for an account that already has access", async () => {
    state.existingGrant = true;
    const response = await redeem({ code: "ABCD-2345" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { alreadyMember: boolean } };
    expect(body.data.alreadyMember).toBe(true);
    expect(state.grants).toBe(0);
  });

  it("writes one grant for a valid code", async () => {
    const response = await redeem({ code: "abcd 2345" });
    expect(response.status).toBe(201);
    expect(state.grants).toBe(1);
  });

  it("refuses a spent code", async () => {
    state.invite = { ...invite, usedAt: new Date(), usedBySub: "someone-else" };
    const response = await redeem({ code: "ABCD-2345" });
    expect(response.status).toBe(404);
    expect(state.grants).toBe(0);
  });

  it("refuses a code whose second reservation lost the race", async () => {
    state.reserved = false;
    const response = await redeem({ code: "ABCD-2345" });
    expect(response.status).toBe(404);
    expect(state.grants).toBe(0);
  });
});

describe("DELETE /api/access-invites/:id", () => {
  it("is gone, so a member cannot revoke an invite", async () => {
    const response = await app.fetch(
      new Request(`http://localhost/api/access-invites/${invite.id}`, { method: "DELETE" }),
    );
    expect(response.status).toBe(404);
    expect(state.calls).toHaveLength(0);
  });
});
