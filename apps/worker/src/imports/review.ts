import type { AiProvider, ReviewInput } from "@rezeptor/ai";
import {
  isIngredientSectionHeader,
  isStrongIngredientHeading,
  type DraftReview,
} from "@rezeptor/core";

/** The names of the ingredients, whether the draft holds strings or objects. */
export function draftIngredientNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      if (item.trim()) names.push(item.trim());
      continue;
    }
    if (item && typeof item === "object") {
      const name = (item as Record<string, unknown>).name;
      if (typeof name === "string" && name.trim()) names.push(name.trim());
    }
  }
  return names;
}

/** The step texts, whether the draft holds strings or objects. */
export function draftStepTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const texts: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      if (item.trim()) texts.push(item.trim());
      continue;
    }
    if (item && typeof item === "object") {
      const text = (item as Record<string, unknown>).text;
      if (typeof text === "string" && text.trim()) texts.push(text.trim());
    }
  }
  return texts;
}

/**
 * The rows whose role a rule cannot settle: an all-caps row may be a group
 * heading ("FÜLLUNG") or a bought food ("SALSA"). The plain-words headings are
 * certain and never go to the model.
 */
export function reviewSuspects(ingredients: string[]): string[] {
  return ingredients.filter(
    (row) => isIngredientSectionHeader(row) && !isStrongIngredientHeading(row),
  );
}

/** The draft as the review call reads it. */
export function reviewInput(
  draft: Record<string, unknown>,
  extra: { sourceLang?: string | null; sourceUrl?: string | null } = {},
): ReviewInput | null {
  const title = typeof draft.title === "string" ? draft.title : "";
  const ingredients = draftIngredientNames(draft.ingredients);
  const steps = draftStepTexts(draft.steps);
  if (!title && ingredients.length === 0 && steps.length === 0) return null;
  const servings =
    typeof draft.servings === "number" && Number.isFinite(draft.servings) ? draft.servings : null;
  return {
    title,
    description: typeof draft.description === "string" ? draft.description : null,
    servingsNote: typeof draft.servingsNote === "string" ? draft.servingsNote : null,
    servings,
    ingredients,
    steps,
    sourceLang:
      extra.sourceLang ?? (typeof draft.sourceLang === "string" ? draft.sourceLang : null),
    sourceUrl: extra.sourceUrl ?? (typeof draft.sourceUrl === "string" ? draft.sourceUrl : null),
    suspects: reviewSuspects(ingredients),
  };
}

/**
 * Ask the model the three questions a rule cannot answer: the yield of a dish
 * that states none, the role of an all-caps row, and the scale of a bare
 * "degrees".
 *
 * The answer only ever fills a gap or keeps a row, so a failed call changes
 * nothing and costs no warning. One attempt: the review runs on every import
 * and a slow model must not hold the job.
 */
export async function reviewDraft(
  draft: Record<string, unknown>,
  loadProvider: () => AiProvider,
  extra: { sourceLang?: string | null; sourceUrl?: string | null } = {},
): Promise<DraftReview | null> {
  const input = reviewInput(draft, extra);
  if (!input) return null;
  try {
    const provider = loadProvider();
    if (typeof provider.reviewDraft !== "function") return null;
    return await provider.reviewDraft(input);
  } catch {
    return null;
  }
}
