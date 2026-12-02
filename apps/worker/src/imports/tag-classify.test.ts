import { describe, expect, it } from "vitest";
import { normalizeDraft } from "@rezeptor/core";
import type { AiProvider } from "@rezeptor/ai";
import { classifyDraftTags } from "./tag-classify";

/**
 * A link with schema.org data skips the extraction call. Its words carry no
 * genus, so this step is the only place that can give them one. Without it the
 * recipe keeps no tag at all.
 */
const draft = {
  title: "Strangolapreti (Priesterwürger)",
  ingredients: ["500 g Brot", "500 g Spinat", "100 g Mehl"],
  steps: ["Brot würfeln und in Milch einweichen."],
  tags: ["grüne nockerl", "nockerl", "priester", "strangolapreti", "gericht", "trentino-südtirol"],
  cuisine: "Trentino-Südtirol",
};

const fake = (tags: Array<{ name: string; genus: string; confidence: number }>): AiProvider =>
  ({ classifyTags: async () => tags }) as unknown as AiProvider;

describe("tags of a structured source", () => {
  it("keeps the classified tags through the normaliser", async () => {
    const classified = await classifyDraftTags(
      draft,
      () =>
        fake([
          { name: "knödel", genus: "gerichtform", confidence: 0.9 },
          { name: "trentino-südtirol", genus: "kueche", confidence: 0.9 },
          { name: "vegetarisch", genus: "ernaehrungsform", confidence: 0.8 },
        ]),
    );
    const result = normalizeDraft(classified);
    expect(result.recipe.tagNames).toEqual(["knödel", "trentino-südtirol", "vegetarisch"]);
    expect(Object.values(result.recipe.tagGenera).sort()).toEqual([
      "ernaehrungsform",
      "gerichtform",
      "kueche",
    ]);
  });

  it("keeps the cuisine when the model is down", async () => {
    const classified = await classifyDraftTags(draft, () => {
      throw new Error("ai_unavailable");
    });
    const result = normalizeDraft(classified);
    expect(result.recipe.tagNames).toEqual(["trentino-südtirol"]);
    expect(result.recipe.tagGenera["trentino-südtirol"]).toBe("kueche");
  });

  it("keeps the cuisine when the model names no tag", async () => {
    const classified = await classifyDraftTags(draft, () => fake([]));
    const result = normalizeDraft(classified);
    expect(result.recipe.tagNames).toEqual(["trentino-südtirol"]);
  });
});
