import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * A share link is a bearer capability for one recipe. The owner creates and
 * revokes it; a visitor without a member session reads that recipe and nothing
 * else. No endpoint outside the recipe detail opens to the token.
 */

type LinkRow = {
  id: string;
  recipeId: string;
  tokenHash: string;
  tokenEnc: string | null;
  createdBy: string;
  createdAt: Date;
  revokedAt: Date | null;
};

const hoisted = vi.hoisted(() => {
  const recipeId = "11111111-1111-4111-8111-111111111111";
  const otherId = "44444444-4444-4444-8444-444444444444";
  const ownerId = "22222222-2222-4222-8222-222222222222";
  return {
    recipeId,
    otherId,
    ownerId,
    state: {
      user: { id: ownerId, name: "Anna", role: "member" },
      links: [] as LinkRow[],
      nextLinkId: "",
      recipes: {} as Record<string, Record<string, unknown>>,
      statements: [] as string[],
    },
  };
});

const { recipeId, otherId, ownerId, state } = hoisted;

function flatRecipe(id: string, title: string, visibility = "members") {
  return {
    id,
    ownerId,
    title,
    description: "Ein Familienrezept.",
    servings: 4,
    servingsMax: null,
    bakingTemperature: "180 °C",
    bakingTime: "30 Min.",
    sourceType: "manual",
    sourceUrl: null,
    rawText: null,
    transcript: null,
    originalLang: null,
    visibility,
    parentId: null,
    rootId: id,
    depth: 0,
    forkedAt: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: new Date("2026-01-01T10:00:00Z"),
    updatedAt: new Date("2026-01-02T10:00:00Z"),
    owner_id: ownerId,
    owner_name: "Anna",
    owner_avatar: null,
    owner_deleted: null,
  };
}

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ").trim();
      state.statements.push(text);
      if (text.includes("insert into private_links")) {
        const row: LinkRow = {
          id: state.nextLinkId,
          recipeId: String(values[0]),
          tokenHash: String(values[1]),
          createdBy: String(values[2]),
          tokenEnc: String(values[3]),
          createdAt: new Date("2026-01-03T10:00:00Z"),
          revokedAt: null,
        };
        state.links.push(row);
        return Promise.resolve([{ id: row.id, createdAt: row.createdAt }]);
      }
      if (text.includes("update private_links")) {
        if (text.includes("id <>")) {
          const id = String(values[0]);
          const keep = String(values[1]);
          for (const item of state.links) {
            if (item.recipeId === id && item.revokedAt === null && item.id !== keep) {
              item.revokedAt = new Date("2026-01-04T10:00:00Z");
            }
          }
          return Promise.resolve([]);
        }
        if (text.includes("where recipe_id =") && !text.includes("where id =")) {
          const id = String(values[0]);
          for (const item of state.links) {
            if (item.recipeId === id && item.revokedAt === null) {
              item.revokedAt = new Date("2026-01-04T10:00:00Z");
            }
          }
          return Promise.resolve([]);
        }
        const link = state.links.find(
          (item) => item.id === values[0] && item.recipeId === values[1] && item.revokedAt === null,
        );
        if (link) link.revokedAt = new Date("2026-01-04T10:00:00Z");
        return Promise.resolve([]);
      }
      if (text.includes("from private_links")) {
        if (text.includes("select true as ok")) {
          const hash = String(values[0]);
          const id = String(values[1]);
          const active = state.links.some(
            (item) => item.tokenHash === hash && item.recipeId === id && item.revokedAt === null,
          );
          return Promise.resolve(active ? [{ ok: true }] : []);
        }
        const id = String(values[0]);
        return Promise.resolve(
          state.links
            .filter((item) => item.recipeId === id && item.revokedAt === null)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((item) => ({
              id: item.id,
              tokenHash: item.tokenHash,
              tokenEnc: item.tokenEnc,
              createdAt: item.createdAt,
              revokedAt: item.revokedAt,
            })),
        );
      }
      if (text.includes("from recipe_ingredients")) {
        return Promise.resolve([
          {
            id: "55555555-5555-4555-8555-555555555555",
            position: 0,
            amount: "200",
            unitKey: "g",
            name: "Mehl",
            note: null,
            lineageKey: "ingredient-1",
          },
        ]);
      }
      if (text.includes("from recipe_steps")) {
        return Promise.resolve([
          {
            id: "66666666-6666-4666-8666-666666666666",
            position: 0,
            text: "Alles vermengen und backen.",
            durationS: null,
            lineageKey: "step-1",
          },
        ]);
      }
      if (text.includes("select id, r2_key as key") && text.includes("from images")) {
        return Promise.resolve([
          {
            id: "77777777-7777-4777-8777-777777777777",
            key: "covers/a.jpg",
            cardKey: null,
            width: 800,
            height: 600,
            kind: "cover",
            position: 0,
          },
        ]);
      }
      return Promise.resolve([]);
    },
    {
      begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (value: unknown) => value,
      unsafe: async (_text: string, params: unknown[]) => {
        const row = state.recipes[String(params[0])];
        return row ? [row] : [];
      },
    },
  );
  return { db: () => sql };
});

vi.mock("../auth", () => ({
  requireUser: async (
    c: {
      req: { header: (name: string) => string | undefined };
      set: (key: string, value: unknown) => void;
    },
    next: () => Promise<void>,
  ) => {
    if (!c.req.header("authorization")) {
      const { unauthenticated } = await import("../errors");
      throw unauthenticated();
    }
    c.set("user", state.user);
    await next();
  },
}));

vi.mock("../media", () => ({
  signedGet: async (key: string) => `/api/media/file/${key}?e=1&s=signed`,
  deleteObject: async () => undefined,
}));

vi.mock("../search-cache", () => ({ bumpSearchCache: () => undefined }));
vi.mock("../notify", () => ({ notify: async () => undefined }));

const { recipes } = await import("./recipes");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/recipes", recipes);

function request(
  path: string,
  init: RequestInit & { token?: string; member?: boolean } = {},
) {
  const headers = new Headers(init.headers);
  if (init.member !== false) headers.set("authorization", "Bearer test-member");
  if (init.token) headers.set("x-link-token", init.token);
  return app.fetch(new Request(`http://localhost${path}`, { ...init, headers }));
}

beforeEach(() => {
  state.links = [];
  state.nextLinkId = "";
  state.statements = [];
  state.recipes = {
    [recipeId]: flatRecipe(recipeId, "Apfelkuchen"),
    [otherId]: flatRecipe(otherId, "Fremdes Rezept"),
  };
});

async function createShare(id = recipeId) {
  state.nextLinkId = crypto.randomUUID();
  const response = await request(`/api/recipes/${id}/links`, { method: "POST" });
  expect(response.status).toBe(201);
  const body = (await response.json()) as {
    data: { id: string; url: string; createdAt: string; revokedAt: string | null };
  };
  const url = new URL(body.data.url);
  expect(url.pathname).toBe(`/r/${id}`);
  const token = url.searchParams.get("link");
  expect(token).toBeTruthy();
  expect(token!.length).toBeGreaterThanOrEqual(40);
  return { id: body.data.id, token: token! };
}

describe("recipe share links", () => {
  it("lets the owner create a high-entropy link and stores a hash plus sealed token", async () => {
    const { token } = await createShare();
    expect(state.links).toHaveLength(1);
    expect(state.links[0]?.tokenHash).not.toBe(token);
    expect(state.links[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(state.links[0]?.tokenEnc).toBeTruthy();
    expect(state.links[0]?.tokenEnc).not.toContain(token);
  });

  it("lists the active link with its URL and reuses it on a second create", async () => {
    const first = await createShare();
    const listed = await request(`/api/recipes/${recipeId}/links`);
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as {
      data: { id: string; url: string | null; createdAt: string; revokedAt: string | null }[];
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ id: first.id, url: expect.stringContaining(first.token) });

    state.nextLinkId = crypto.randomUUID();
    const second = await request(`/api/recipes/${recipeId}/links`, { method: "POST" });
    expect(second.status).toBe(200);
    const reused = (await second.json()) as { data: { id: string; url: string } };
    expect(reused.data.id).toBe(first.id);
    expect(reused.data.url).toBe(body.data[0]?.url);
    expect(state.links).toHaveLength(1);
  });

  it("opens the shared recipe to a visitor without a member session", async () => {
    const { token } = await createShare();
    const response = await request(`/api/recipes/${recipeId}`, {
      token,
      member: false,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: true;
      data: {
        id: string;
        title: string;
        ingredients: { name: string }[];
        steps: { text: string }[];
        images: { url: string }[];
        canEdit: boolean;
        canComment: boolean;
        canCook: boolean;
        canRate: boolean;
        canFork: boolean;
        canShare: boolean;
        myCookStatus?: unknown;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.data.id).toBe(recipeId);
    expect(body.data.title).toBe("Apfelkuchen");
    expect(body.data.ingredients.map((item) => item.name)).toEqual(["Mehl"]);
    expect(body.data.steps.map((item) => item.text)).toEqual(["Alles vermengen und backen."]);
    expect(body.data.images[0]?.url).toContain("/api/media/file/covers/a.jpg");
    expect(body.data.canEdit).toBe(false);
    expect(body.data.canComment).toBe(false);
    expect(body.data.canCook).toBe(false);
    expect(body.data.canRate).toBe(false);
    expect(body.data.canFork).toBe(false);
    expect(body.data.canShare).toBe(false);
    expect(body.data.myCookStatus).toBeUndefined();
  });

  it("refuses the token for another recipe and for other API routes", async () => {
    const { token } = await createShare();
    const other = await request(`/api/recipes/${otherId}`, { token, member: false });
    expect(other.status).toBe(404);

    const source = await request(`/api/recipes/${recipeId}/source`, { token, member: false });
    expect(source.status).toBe(401);

    const list = await request("/api/recipes", { token, member: false });
    expect(list.status).toBe(401);
  });

  it("refuses a wrong token and a request without a token", async () => {
    await createShare();
    const wrong = await request(`/api/recipes/${recipeId}`, {
      token: "not-the-right-token-value",
      member: false,
    });
    expect(wrong.status).toBe(404);

    const missing = await request(`/api/recipes/${recipeId}`, { member: false });
    expect(missing.status).toBe(401);
  });

  it("stops serving the recipe after the owner revokes the link and creates a new one next", async () => {
    const { id, token } = await createShare();
    const revoke = await request(`/api/recipes/${recipeId}/links/${id}`, { method: "DELETE" });
    expect(revoke.status).toBe(200);
    const revoked = await request(`/api/recipes/${recipeId}`, { token, member: false });
    expect(revoked.status).toBe(404);
    expect(await revoked.json()).toMatchObject({ ok: false, code: "not_found" });

    const listed = await request(`/api/recipes/${recipeId}/links`);
    expect(await listed.json()).toMatchObject({ ok: true, data: [] });

    state.nextLinkId = crypto.randomUUID();
    const next = await request(`/api/recipes/${recipeId}/links`, { method: "POST" });
    expect(next.status).toBe(201);
    const fresh = (await next.json()) as { data: { id: string; url: string } };
    expect(fresh.data.id).not.toBe(id);
    expect(fresh.data.url).not.toContain(token);
  });

  it("stops serving a link when the recipe becomes private or deleted", async () => {
    const { token } = await createShare();
    state.recipes[recipeId] = flatRecipe(recipeId, "Apfelkuchen", "private");
    const privateResponse = await request(`/api/recipes/${recipeId}`, { token, member: false });
    expect(privateResponse.status).toBe(404);

    state.recipes[recipeId] = { ...flatRecipe(recipeId, "Apfelkuchen"), deletedAt: new Date() };
    const deleted = await request(`/api/recipes/${recipeId}`, { token, member: false });
    expect(deleted.status).toBe(404);
  });
});
