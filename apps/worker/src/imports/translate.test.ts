import { describe, expect, it } from "vitest";
import type { AiProvider } from "@rezeptor/ai";
import { draftNeedsTranslation, translateDraft } from "./translate";

const swedish = {
  title: "Kanelbullar",
  description: null,
  ingredients: ["50 g jäst", "5 dl mjölk", "150 g smör"],
  steps: ["Smula jästen i en bunke.", "Låt degen jäsa."],
  sourceLang: "sv",
};

const german = {
  title: "Kartoffelsuppe",
  description: "Mit Lauch und Majoran",
  ingredients: ["1 kg Kartoffeln", "1 Bund Lauch"],
  steps: ["Die Kartoffeln mit dem Lauch in der Brühe kochen."],
};

const provider = (result: unknown) =>
  ({
    translateRecipe: async () => result,
  }) as unknown as AiProvider;

/**
 * A structured page is translated once, before the tags. A German page costs
 * no call; a page without a declared language is judged by its own text.
 */
describe("translation of a structured draft", () => {
  it("translates a declared non-German draft", () => {
    expect(draftNeedsTranslation(swedish, "sv")).toBe(true);
  });

  it("never translates a German draft", () => {
    expect(draftNeedsTranslation(german, "de")).toBe(false);
    expect(draftNeedsTranslation(german, "de-DE")).toBe(false);
    expect(draftNeedsTranslation(german, null)).toBe(false);
  });

  it("judges a draft without a declared language by its text", () => {
    expect(draftNeedsTranslation(swedish, null)).toBe(true);
    expect(draftNeedsTranslation({ ...swedish, sourceLang: undefined }, null)).toBe(true);
  });

  it("replaces title, ingredients and steps with the German answer", () => {
    const translated = translateDraft(
      swedish,
      provider({
        title: "Zimtschnecken",
        description: null,
        ingredients: ["50 g Hefe", "5 dl Milch", "150 g Butter"],
        steps: ["Hefe in einer Schüssel zerbröseln.", "Den Teig gehen lassen."],
      }),
      "sv",
    );
    return translated.then((draft) => {
      expect(draft.title).toBe("Zimtschnecken");
      expect(draft.ingredients).toEqual(["50 g Hefe", "5 dl Milch", "150 g Butter"]);
      expect(draft.sourceLang).toBe("sv");
      expect(draft.steps).toHaveLength(2);
    });
  });
});
