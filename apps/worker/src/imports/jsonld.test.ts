import { describe, expect, it } from "vitest";
import { parseRecipeJsonLd } from "../fetch-source";

/**
 * The page's keywords, category and cuisine describe the page, not the dish.
 * The parser must not turn them into tags; the model names the tags instead.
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

describe("json-ld draft", () => {
  it("carries no tag of its own", () => {
    const parsed = parseRecipeJsonLd(page, "https://a-modo-mio.at/strangolapreti-d/");
    expect(parsed).not.toBeNull();
    expect(parsed?.draft).not.toHaveProperty("tags");
    expect(parsed?.draft).not.toHaveProperty("cuisine");
    expect(parsed?.draft.title).toBe("Strangolapreti (Priesterwürger)");
    expect(parsed?.draft.ingredients).toEqual(["500 g Brot", "500 g Spinat"]);
  });

  it("does not take a listing page for a recipe", () => {
    // A category page can carry a Recipe node with ingredients, no steps and no
    // yield. It is a list of recipes, not one recipe.
    const listing = `<html><body><script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Recipe",
      name: "Japanische Kueche: 1482 Rezepte",
      recipeIngredient: ["Sojasauce", "Oel", "Eier", "Zucker", "Reis", "Sesam"],
    })}</script></body></html>`;
    expect(parseRecipeJsonLd(listing, "https://russianfood.com/recipes/bytype/?fid=154")).toBeNull();
  });
});
