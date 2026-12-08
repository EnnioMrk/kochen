import { describe, expect, it } from "vitest";
import type { AiProvider, ReviewInput } from "@rezeptor/ai";
import { reviewDraft, reviewInput, reviewSuspects } from "./review";

const draft = {
  title: "Salsa",
  ingredients: ["SALSA", "FOR THE SALAD", "2 Tomaten", "TEIG"],
  steps: ["Tomaten grillen."],
};

describe("content check of a draft", () => {
  it("asks only about the rows a rule cannot settle", () => {
    // "FOR THE SALAD" is a certain heading, so the model never sees it.
    expect(reviewSuspects(draft.ingredients)).toEqual(["SALSA", "TEIG"]);
  });

  it("reads object and string drafts the same", () => {
    const input = reviewInput({
      title: "T",
      ingredients: [{ name: "SALSA", amount: 1 }],
      steps: [{ text: "Mischen.", durationS: null }],
    });
    expect(input?.ingredients).toEqual(["SALSA"]);
    expect(input?.steps).toEqual(["Mischen."]);
    expect(input?.suspects).toEqual(["SALSA"]);
  });

  it("sends no call for an empty draft", async () => {
    let called = false;
    const provider = {
      reviewDraft: async () => {
        called = true;
        return { servings: null, ingredientRows: null, ovenScale: null };
      },
    } as unknown as AiProvider;
    await expect(reviewDraft({}, () => provider)).resolves.toBeNull();
    expect(called).toBe(false);
  });

  it("keeps the rules when the call fails", async () => {
    const provider = {
      reviewDraft: async () => {
        throw new Error("down");
      },
    } as unknown as AiProvider;
    await expect(reviewDraft(draft, () => provider)).resolves.toBeNull();
  });

  it("passes a complete answer through", async () => {
    const seen: ReviewInput[] = [];
    const provider = {
      reviewDraft: async (input: ReviewInput) => {
        seen.push(input);
        return { servings: 6, ingredientRows: ["SALSA"], ovenScale: "C" as const };
      },
    } as unknown as AiProvider;
    const review = await reviewDraft(draft, () => provider, { sourceLang: "en-GB" });
    expect(review).toEqual({ servings: 6, ingredientRows: ["SALSA"], ovenScale: "C" });
    expect(seen[0]?.suspects).toEqual(["SALSA", "TEIG"]);
    expect(seen[0]?.sourceLang).toBe("en-GB");
  });

  it("works without a provider that knows the check", async () => {
    const provider = {} as unknown as AiProvider;
    await expect(reviewDraft(draft, () => provider)).resolves.toBeNull();
  });
});
