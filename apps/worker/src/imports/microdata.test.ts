import { describe, expect, it } from "vitest";
import { parseRecipeJsonLd, parseRecipeMicrodata } from "../fetch-source";

/** Older pages carry the recipe as microdata, with no ld+json block. */
const page = `<!doctype html><html lang="es"><head><title>Mole poblano</title></head><body>
<div itemscope itemtype="https://schema.org/Recipe">
  <h1 itemprop="name">Mole poblano</h1>
  <span itemprop="recipeYield">8 porciones</span>
  <meta itemprop="totalTime" content="PT3H40M" />
  <ul>
    <li itemprop="recipeIngredient">250 g de chile mulato</li>
    <li itemprop="recipeIngredient">100 g de almendra</li>
  </ul>
  <div itemprop="recipeInstructions">
    <ol>
      <li itemprop="text">Los chiles se limpian.</li>
      <li itemprop="text">Todo se muele.</li>
    </ol>
  </div>
  <img itemprop="image" src="/mole.jpg" />
</div>
</body></html>`;

describe("microdata recipe", () => {
  it("reads ingredients, steps, yield and time without ld+json", () => {
    expect(parseRecipeJsonLd(page, "https://laroussecocina.mx/receta/mole-poblano-2")).toBeNull();
    const parsed = parseRecipeMicrodata(page, "https://laroussecocina.mx/receta/mole-poblano-2");
    expect(parsed?.draft.title).toBe("Mole poblano");
    expect(parsed?.draft.ingredients).toEqual(["250 g de chile mulato", "100 g de almendra"]);
    expect(parsed?.draft.steps).toEqual(["Los chiles se limpian.", "Todo se muele."]);
    expect(parsed?.draft.servings).toBe(8);
    expect(parsed?.draft.totalTime).toBe("PT3H40M");
    expect(parsed?.draft.image).toBe("/mole.jpg");
    expect(parsed?.sourceLang).toBe("es");
  });

  it("returns null when the page has no recipe markup", () => {
    expect(parseRecipeMicrodata("<html><body><p>Kein Rezept.</p></body></html>", "https://x.test")).toBeNull();
  });

  it("splits a list that one wrapper holds as br lines and p steps", () => {
    const flat = `<html lang="sv"><body>
      <div itemscope itemtype="https://schema.org/Recipe">
        <h1 itemprop="name">Kanelbullar</h1>
        <div itemprop="recipeIngredient">
          <p>50 g jäst<br/>5 dl mjölk<br/>150 g smör</p>
          <p><b>Fyllning</b><br/>200 g smör<br/>3 msk kanel</p>
        </div>
        <div itemprop="recipeInstructions">
          <p>Smula jästen i en bunke.</p>
          <p>Låt degen jäsa i 30 minuter.</p>
        </div>
      </div>
    </body></html>`;
    const parsed = parseRecipeMicrodata(flat, "https://www.dansukker.se/se/recept/kanelbullar");
    expect(parsed?.draft.ingredients).toEqual([
      "50 g jäst",
      "5 dl mjölk",
      "150 g smör",
      "Fyllning",
      "200 g smör",
      "3 msk kanel",
    ]);
    expect(parsed?.draft.steps).toEqual(["Smula jästen i en bunke.", "Låt degen jäsa i 30 minuter."]);
  });
});
