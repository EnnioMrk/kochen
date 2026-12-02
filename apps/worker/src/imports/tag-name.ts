import type { AiProvider } from "@rezeptor/ai";

/** The words of a draft as plain strings; a missing field is an empty list. */
export function draftWords(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/**
 * Name the tags of a structured import.
 *
 * A schema.org page names its own keywords, category and cuisine, but a tag is
 * a property of the dish and no page owns it. The source words are never used:
 * the model names the tags the way it does for a video, from the recipe alone.
 *
 * The answer goes through the same guard as every tag, so a word without a
 * genus stays out. A failed call leaves the recipe without tags and never fails
 * the import; the review screen can still ask for suggestions.
 */
export async function nameDraftTags(
  draft: Record<string, unknown>,
  loadProvider: () => AiProvider,
): Promise<Record<string, unknown>> {
  const title = typeof draft.title === "string" ? draft.title : "";
  const description = typeof draft.description === "string" ? draft.description : null;
  const ingredients = draftWords(draft.ingredients);
  const steps = draftWords(draft.steps);
  if (!title && ingredients.length === 0 && steps.length === 0) return draft;

  try {
    const provider = loadProvider();
    const result = await provider.suggestTags({
      recipe: {
        title,
        description,
        ingredients: ingredients.map((name, position) => ({
          position,
          amount: null,
          unit: null,
          name,
          note: null,
        })),
        steps: steps.map((text, position) => ({ position, text, durationS: null })),
      },
      existingTags: [],
    });
    return { ...draft, tags: result.newTags };
  } catch {
    return draft;
  }
}
