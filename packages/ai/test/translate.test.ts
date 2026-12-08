import { describe, expect, it } from "vitest";
import { translatedDraft, type TranslateInput } from "../src/provider";

const input: TranslateInput = {
  title: "Kanelbullar",
  description: null,
  ingredients: ["50 g jäst", "5 dl mjölk", "150 g smör"],
  steps: ["Smula jästen i en bunke.", "Låt degen jäsa."],
  sourceLang: "sv",
};

/**
 * The translation may change words, never the structure: an amount under the
 * wrong name is worse than an untranslated draft.
 */
describe("translated draft", () => {
  it("keeps the translated words when the lists keep their length", () => {
    const result = translatedDraft(input, {
      title: "Zimtschnecken",
      description: null,
      ingredients: ["50 g Hefe", "5 dl Milch", "150 g Butter"],
      steps: ["Hefe in einer Schüssel zerbröseln.", "Den Teig gehen lassen."],
    });
    expect(result.title).toBe("Zimtschnecken");
    expect(result.ingredients).toEqual(["50 g Hefe", "5 dl Milch", "150 g Butter"]);
    expect(result.steps).toHaveLength(2);
  });

  it("falls back to the source list when the model merged a row", () => {
    const result = translatedDraft(input, {
      title: "Zimtschnecken",
      ingredients: ["50 g Hefe", "5 dl Milch und 150 g Butter"],
      steps: ["Hefe in einer Schüssel zerbröseln."],
    });
    expect(result.ingredients).toEqual(input.ingredients);
    expect(result.steps).toEqual(input.steps);
  });

  it("keeps the source title when the answer has none", () => {
    const result = translatedDraft(input, { ingredients: ["a", "b", "c"], steps: ["x", "y"] });
    expect(result.title).toBe("Kanelbullar");
  });
});
