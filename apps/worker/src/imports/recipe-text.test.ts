import { describe, expect, it } from "vitest";
import { recipeText } from "../fetch-source";

/**
 * Readability is article-oriented: it drops a plugin ingredient list and can
 * pick the comment thread instead of the recipe. The fallback text must keep
 * the amounts the page states and must leave the discussion out.
 */
describe("recipe text for the model", () => {
  it("merges a plugin ingredient list that Readability drops", () => {
    const page = `<html><body>
      <article>
        <h1>Zimtschnecken</h1>
        <p>Cinnamon buns are a Swedish classic. The dough rests until it doubles.</p>
      </article>
      <div class="wprm-recipe-ingredients">
        <li class="wprm-recipe-ingredient">50 g Hefe</li>
        <li class="wprm-recipe-ingredient">250 ml Milch</li>
        <li class="wprm-recipe-ingredient">500 g Mehl</li>
      </div>
    </body></html>`;
    const text = recipeText(page, "https://example.test/kanelbullar");
    expect(text).toContain("50 g Hefe");
    expect(text).toContain("250 ml Milch");
    expect(text).toContain("500 g Mehl");
  });

  it("removes the comment thread before the reader sees the page", () => {
    const page = `<html><body>
      <article><h1>Frikadeller</h1><p>500 g Hackfleisch, 1 Ei, 2 EL Mehl. Alles mischen.</p></article>
      <div id="comments">
        <p>Kommentarer 2025-09-29: Ich habe das Rezept mit 3 kg Hack gemacht.</p>
      </div>
    </body></html>`;
    const text = recipeText(page, "https://example.test/frikadeller");
    expect(text).toContain("500 g Hackfleisch");
    expect(text).not.toContain("Kommentarer");
  });
});
