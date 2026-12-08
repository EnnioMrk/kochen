import type { AiProvider } from "@rezeptor/ai";
import { looksGerman } from "@rezeptor/core";
import { draftWords } from "./tag-name";

/** The words of a draft in one text, for the language check. */
export function draftText(draft: Record<string, unknown>): string {
  return [
    typeof draft.title === "string" ? draft.title : "",
    ...draftWords(draft.ingredients).slice(0, 20),
    ...draftWords(draft.steps).slice(0, 10).map((step) => step.slice(0, 200)),
  ].join("\n");
}

/**
 * Does this draft need the translation call?
 *
 * A declared German source never does. A declared other language always does.
 * Without a language the text decides, so a German page without `inLanguage`
 * costs no call.
 */
export function draftNeedsTranslation(
  draft: Record<string, unknown>,
  sourceLang: string | null,
): boolean {
  const lang = (sourceLang ?? "").toLowerCase().slice(0, 2);
  if (lang === "de") return false;
  const text = draftText(draft);
  if (!text.trim()) return false;
  if (lang) return true;
  return !looksGerman(text);
}

/**
 * Translate one structured draft. The provider keeps the lists at the same
 * length and preserves every amount. A call that fails changes nothing: the
 * caller keeps the source draft, and the review then says
 * `uebersetzung_fehlt` instead of showing a mixed-language recipe.
 */
export async function translateDraft(
  draft: Record<string, unknown>,
  provider: AiProvider,
  sourceLang: string | null,
): Promise<Record<string, unknown>> {
  const title = typeof draft.title === "string" ? draft.title : "";
  const description = typeof draft.description === "string" ? draft.description : null;
  const ingredients = draftWords(draft.ingredients);
  const steps = draftWords(draft.steps);
  if (!title && ingredients.length === 0 && steps.length === 0) return draft;

  const translated = await provider.translateRecipe({
    title,
    description,
    ingredients,
    steps,
    sourceLang,
  });
  return {
    ...draft,
    title: translated.title || title,
    description: translated.description,
    ingredients: translated.ingredients,
    steps: translated.steps,
  };
}
