import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

/**
 * Replacing a stored photo must point the row at the new key, build its card
 * and screen copies, and remove the old source and both old copies.
 */

const recipeId = "11111111-1111-4111-8111-111111111111";
const imageId = "33333333-3333-4333-8333-333333333333";
const viewerId = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({
  statements: [] as string[],
  updateValues: [] as unknown[],
  image: {
    key: "imports/u1/photo/2026-12-19/old-1920.webp",
    cardKey: "imports/u1/photo/2026-12-19/old-1920-card.webp",
    displayKey: "imports/u1/photo/2026-12-19/old-1920-display.webp",
  } as { key: string; cardKey: string | null; displayKey: string | null } | null,
  access: { view: true, edit: true },
  normalized: {
    key: "imports/u1/photo/2026-12-20/new-1920.webp",
    width: 800,
    height: 600,
  },
  variants: {
    cardKey: "imports/u1/photo/2026-12-20/new-1920-card.webp",
    displayKey: "imports/u1/photo/2026-12-20/new-1920-display.webp",
  } as { cardKey?: string; displayKey?: string },
  variantsFail: false,
  normalizeCalls: 0,
  variantInputs: [] as unknown[],
  deleted: [] as string[],
  bytes: new Uint8Array([1, 2, 3]),
  getCalls: [] as string[],
}));

vi.mock("@rezeptor/db", () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(" ").replace(/\s+/g, " ").trim();
      state.statements.push(text);
      if (text.includes("select r2_key")) return Promise.resolve(state.image ? [state.image] : []);
      if (text.includes("update images")) {
        state.updateValues = values;
        if (!state.image) return Promise.resolve([]);
        return Promise.resolve([
          {
            id: imageId,
            key: state.normalized.key,
            width: state.normalized.width,
            height: state.normalized.height,
            kind: "cover",
            position: 0,
          },
        ]);
      }
      return Promise.resolve([]);
    },
    { begin: async (fn: (tx: unknown) => Promise<unknown>) => fn(sql), json: (value: unknown) => value },
  );
  return { db: () => sql };
});

vi.mock("../auth", () => ({
  requireUser: async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
    c.set("user", { id: viewerId });
    await next();
  },
}));

vi.mock("../repo", () => ({
  RECIPE_SELECT: "select r.* from recipes r",
  commentsFor: async () => [],
  detailFor: async () => ({}),
  friendIdsOf: async () => [],
  mapFlat: (row: unknown) => row,
  requireRecipeRow: async () => ({ id: recipeId }),
  requireVisible: async () => ({ row: { id: recipeId }, access: state.access }),
  toSummaries: async () => [],
}));

vi.mock("../search-cache", () => ({ bumpSearchCache: () => undefined }));
vi.mock("../notify", () => ({ notify: async () => undefined }));

vi.mock("../photo-normalize", () => ({
  normalizeUploadedPhoto: async () => {
    state.normalizeCalls += 1;
    return state.normalized;
  },
}));

vi.mock("../media-cards", () => ({
  ensureVariants: async (key: string, existing: unknown) => {
    state.variantInputs.push({ key, existing });
    if (state.variantsFail) throw new Error("encode_failed");
    return state.variants;
  },
}));

vi.mock("../media", () => ({
  signedGet: async (key: string) => `https://media.test/${key}`,
  deleteObject: async (key: string) => {
    state.deleted.push(key);
  },
  getObject: async (key: string) => {
    state.getCalls.push(key);
    return state.bytes;
  },
}));

const { recipes } = await import("./recipes");
const { errorResponse } = await import("../errors");

const app = new Hono();
app.onError((error, c) => errorResponse(error, c));
app.route("/api/recipes", recipes);

function replace(body: unknown = { key: "imports/u1/photo/2026-12-20/crop.webp" }) {
  return app.fetch(
    new Request(`http://localhost/api/recipes/${recipeId}/images/${imageId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  state.statements = [];
  state.updateValues = [];
  state.image = {
    key: "imports/u1/photo/2026-12-19/old-1920.webp",
    cardKey: "imports/u1/photo/2026-12-19/old-1920-card.webp",
    displayKey: "imports/u1/photo/2026-12-19/old-1920-display.webp",
  };
  state.access = { view: true, edit: true };
  state.variantsFail = false;
  state.normalizeCalls = 0;
  state.variantInputs = [];
  state.deleted = [];
  state.getCalls = [];
});

function source() {
  return app.fetch(
    new Request(`http://localhost/api/recipes/${recipeId}/images/${imageId}/source`),
  );
}

describe("GET /api/recipes/:id/images/:imageId/source", () => {
  it("returns the stored photo from the app with its content type", async () => {
    const response = await source();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(state.bytes);
    expect(state.getCalls).toEqual([state.image?.key]);
  });

  it("answers not found for a photo that is not on this recipe", async () => {
    state.image = null;
    const response = await source();
    expect(response.status).toBe(404);
    expect(state.getCalls).toEqual([]);
  });
});

describe("PUT /api/recipes/:id/images/:imageId", () => {
  it("replaces the photo, builds its copies and removes the old files", async () => {
    const response = await replace();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        image: {
          id: string;
          url: string;
          thumbUrl?: string;
          width: number | null;
          height: number | null;
          kind: string;
          position: number;
        };
      };
    };
    expect(body.data.image).toEqual({
      id: imageId,
      url: `https://media.test/${state.normalized.key}`,
      thumbUrl: `https://media.test/${state.variants.cardKey}`,
      width: 800,
      height: 600,
      kind: "cover",
      position: 0,
    });
    expect(state.variantInputs).toEqual([{ key: state.normalized.key, existing: {} }]);
    expect(state.deleted.sort()).toEqual(
      [
        "imports/u1/photo/2026-12-19/old-1920.webp",
        "imports/u1/photo/2026-12-19/old-1920-card.webp",
        "imports/u1/photo/2026-12-19/old-1920-display.webp",
      ].sort(),
    );
    expect(state.updateValues).toContain(state.normalized.key);
    expect(state.updateValues).toContain(state.variants.cardKey);
    expect(state.updateValues).toContain(state.variants.displayKey);
  });

  it("keeps the new photo when the variant copies fail", async () => {
    state.variantsFail = true;
    const response = await replace();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { image: { url: string; thumbUrl?: string } } };
    expect(body.data.image.url).toBe(`https://media.test/${state.normalized.key}`);
    expect(body.data.image.thumbUrl).toBeUndefined();
    expect(state.deleted).toHaveLength(3);
  });

  it("answers not found for a photo that is not on this recipe", async () => {
    state.image = null;
    const response = await replace();
    expect(response.status).toBe(404);
    expect(state.normalizeCalls).toBe(0);
    expect(state.deleted).toEqual([]);
  });

  it("refuses a member who may not edit the recipe", async () => {
    state.access = { view: true, edit: false };
    const response = await replace();
    expect(response.status).toBe(403);
    expect(state.normalizeCalls).toBe(0);
    expect(state.deleted).toEqual([]);
  });
});
