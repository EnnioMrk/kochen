import type { AiProvider, TagSuggestion } from "@rezeptor/ai";
import { logger } from "../config";

/** The words of a draft as plain strings; a missing field is an empty list. */
export function draftWords(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/**
 * Give the words of a structured source their genus.
 *
 * schema.org names keywords, a category and the cuisine, but it cannot say
 * which question a word answers. Without a genus a word is not a tag, so the
 * model names the genus once, here. A failed call keeps the cuisine, which the
 * schema.org standard fixes to the kitchen question, and never fails the import.
 */
export async function classifyDraftTags(
  draft: Record<string, unknown>,
  loadProvider: () => AiProvider,
): Promise<Record<string, unknown>> {
  const words = draftWords(draft.tags).slice(0, 20);
  const title = typeof draft.title === "string" ? draft.title : "";
  const cuisine = typeof draft.cuisine === "string" ? draft.cuisine.trim() : "";
  const fallback: Record<string, unknown>[] = cuisine
    ? [{ name: cuisine, genus: "kueche", confidence: 0.9 }]
    : [];
  try {
    const provider = loadProvider();
    const tags: TagSuggestion[] = await provider.classifyTags({
      words,
      recipe: {
        title,
        ingredients: draftWords(draft.ingredients),
        steps: draftWords(draft.steps),
      },
    });
    if (tags.length === 0) return { ...draft, tags: fallback };
    return { ...draft, tags };
  } catch (error) {
    logger.warn({ err: (error as Error).message, title }, "tag_classify_failed");
    return { ...draft, tags: fallback };
  }
}
