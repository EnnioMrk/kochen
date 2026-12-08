import { describe, expect, it } from "vitest";
import type { AiProvider } from "@rezeptor/ai";
import { normalizeDraft } from "@rezeptor/core";
import { nameDraftTags } from "./tag-name";

/**
 * A page with schema.org data names its own keywords, category and cuisine.
 * Those words are not tags of the dish: the model names the tags instead, the
 * same way it does for a video.
 */
const draft = {
  title: "Strangolapreti (Priesterwürger)",
  description: "Grüne Nockerl mit Geschichte",
  ingredients: ["500 g Brot", "500 g Spinat", "100 g Mehl"],
  steps: ["Brot würfeln und in Milch einweichen."],
  /** A stale shape: an older draft may still carry the page's own words. */
  tags: ["grüne nockerl", "gericht"],
};

const providerWith = (newTags: Array<{ name: string; genus: string | null; confidence: number }>) =>
  ({
    suggestTags: async () => ({ existing: [], newTags }),
  }) as unknown as AiProvider;

describe("tags of a structured import", () => {
  it("keeps the tags the model names, not the words of the page", async () => {
    const received: unknown[] = [];
    const provider = {
      suggestTags: async (input: unknown) => {
        received.push(input);
        return {
          existing: [],
          newTags: [
            { name: "knödel", genus: "gerichtform", confidence: 0.9 },
            { name: "trentino-südtirol", genus: "kueche", confidence: 0.85 },
          ],
        };
      },
    } as unknown as AiProvider;

    const named = await nameDraftTags(draft, () => provider);
    const result = normalizeDraft(named.draft);

    expect(result.recipe.tagNames).toEqual(["knödel", "trentino-südtirol"]);
    // The page's words never reach the model and never reach the recipe.
    const sent = JSON.stringify(received);
    expect(sent).not.toContain("grüne nockerl");
    expect(sent).not.toContain("gericht");
  });

  it("drops a named tag that carries no genus", async () => {
    const named = await nameDraftTags(draft, () =>
      providerWith([
        { name: "knödel", genus: "gerichtform", confidence: 0.9 },
        { name: "hausgemacht", genus: null, confidence: 0.9 },
      ]),
    );
    const result = normalizeDraft(named.draft);
    expect(result.recipe.tagNames).toEqual(["knödel"]);
  });

  it("reports a failed tag call instead of an empty list", async () => {
    const named = await nameDraftTags(
      draft,
      () => {
        throw new Error("ai_unavailable");
      },
      { retryDelayMs: 0 },
    );
    expect(named.failed).toBe(true);
    const result = normalizeDraft(named.draft);
    expect(result.recipe.tagNames).toEqual([]);
  });
});
