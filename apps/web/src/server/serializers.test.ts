import { describe, expect, it } from "vitest";
import type { RecipeRow } from "./serializers";
import { toDetail, toSummary } from "./serializers";

const row: RecipeRow = {
  id: "11111111-1111-1111-1111-111111111111",
  ownerId: "22222222-2222-2222-2222-222222222222",
  title: "Pfannkuchen",
  description: "Ein schnelles Rezept.",
  servings: 4,
  servingsMax: null,
  bakingTemperature: null,
  bakingTime: null,
  sourceType: "photo",
  sourceUrl: null,
  rawText: "200 g Mehl\n2 Eier",
  transcript: null,
  originalLang: "de",
  visibility: "private",
  parentId: null,
  rootId: null,
  depth: 0,
  forkedAt: null,
  archivedAt: null,
  deletedAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  owner: {
    id: "22222222-2222-2222-2222-222222222222",
    name: "Anna",
    avatarUrl: null,
    deletedAt: null,
  },
};

describe("recipe serializers", () => {
  it("keeps the long body text and the card-only fields out of a summary", () => {
    const summary = toSummary(row, {
      tags: ["suess"],
      tagWeights: { suess: 0.9 },
      tagGenera: { suess: "geschmack" },
    });
    expect(summary.description).toBeNull();
    expect(summary.tagWeights).toEqual({});
    expect(summary.tagGenera).toEqual({});
    expect(summary).not.toHaveProperty("rawText");
  });

  it("marks the source text in the detail instead of sending it", () => {
    const detail = toDetail(row, {
      ingredients: [],
      steps: [],
      images: [],
      access: { view: true, comment: true, edit: true, share: true },
      extras: {
        tags: ["suess"],
        tagWeights: { suess: 0.9 },
        tagGenera: { suess: "geschmack" },
      },
    });
    expect(detail.description).toBe("Ein schnelles Rezept.");
    expect(detail.tagWeights).toEqual({ suess: 0.9 });
    expect(detail.tagGenera).toEqual({ suess: "geschmack" });
    expect(detail.hasRawText).toBe(true);
    expect(detail.hasTranscript).toBe(false);
    expect(detail).not.toHaveProperty("rawText");
  });
});
