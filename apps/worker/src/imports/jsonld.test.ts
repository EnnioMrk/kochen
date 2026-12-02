import { describe, expect, it } from "vitest";
import { parseRecipeJsonLd } from "../fetch-source";

/**
 * schema.org names words but no taxonomy. The parser must hand every word it
 * has to the tag classifier: keywords, the category and the cuisine.
 */
const page = `<!doctype html><html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Recipe",
  "name": "Strangolapreti (Priesterwürger)",
  "description": "Grüne Nockerl mit Geschichte",
  "recipeYield": "6 Personen",
  "keywords": "Grüne Nockerl, nockerl, Priester, strangolapreti",
  "recipeCategory": ["Gericht"],
  "recipeCuisine": ["Trentino-Südtirol"],
  "recipeIngredient": ["500 g Brot", "500 g Spinat"],
  "recipeInstructions": [{"@type": "HowToStep", "text": "Brot würfeln."}]
}
</script></head><body><h1>Strangolapreti</h1></body></html>`;

describe("json-ld source words", () => {
  it("hands keywords, category and cuisine to the classifier", () => {
    const parsed = parseRecipeJsonLd(page, "https://a-modo-mio.at/strangolapreti-d/");
    expect(parsed).not.toBeNull();
    expect(parsed?.draft.tags).toEqual([
      "grüne nockerl",
      "nockerl",
      "priester",
      "strangolapreti",
      "gericht",
      "trentino-südtirol",
    ]);
    expect(parsed?.draft.cuisine).toBe("Trentino-Südtirol");
  });

  it("does not invent words when the page names none", () => {
    const bare = page.replace(/"keywords":.*\n/, "").replace(/"recipeCategory".*\n/, "").replace(/"recipeCuisine".*\n/, "");
    const parsed = parseRecipeJsonLd(bare, "https://example.test/rezept");
    expect(parsed?.draft.tags).toEqual([]);
  });
});
