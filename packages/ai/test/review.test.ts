import { describe, expect, it } from "vitest";
import { reviewedDraft, type ReviewInput } from "../src/provider";

const input: ReviewInput = {
  title: "Salsa mit gegrillten Tomaten",
  description: null,
  servingsNote: "1 Springform (26 cm)",
  servings: null,
  ingredients: ["SALSA", "2 Tomaten", "1 Zwiebel"],
  steps: ["Tomaten grillen."],
  sourceLang: "en-GB",
  sourceUrl: "https://example.com/salsa",
  suspects: ["SALSA"],
};

describe("reviewed draft", () => {
  it("keeps only a row the draft really holds", () => {
    expect(reviewedDraft(input, { ingredientRows: ["SALSA"] }).ingredientRows).toEqual(["SALSA"]);
    // A row the draft does not hold is a model slip, not a rescue.
    expect(reviewedDraft(input, { ingredientRows: ["Zauberpulver"] }).ingredientRows).toBeNull();
    expect(reviewedDraft(input, { ingredientRows: ["salsa"] }).ingredientRows).toEqual(["salsa"]);
  });

  it("drops a yield outside a real range", () => {
    expect(reviewedDraft(input, { servings: 900 }).servings).toBeNull();
    expect(reviewedDraft(input, { servings: 0 }).servings).toBeNull();
    expect(reviewedDraft(input, { servings: "acht" }).servings).toBeNull();
    expect(reviewedDraft(input, { servings: 8 }).servings).toBe(8);
  });

  it("reads only a known scale", () => {
    expect(reviewedDraft(input, { ovenScale: "C" }).ovenScale).toBe("C");
    expect(reviewedDraft(input, { ovenScale: "Fahrenheit" }).ovenScale).toBe("F");
    expect(reviewedDraft(input, { ovenScale: "K" }).ovenScale).toBeNull();
    expect(reviewedDraft(input, {}).ovenScale).toBeNull();
  });
});
