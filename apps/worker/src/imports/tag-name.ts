import type { AiProvider } from "@rezeptor/ai";

/** The words of a draft as plain strings; a missing field is an empty list. */
export function draftWords(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export type TagResult = {
  draft: Record<string, unknown>;
  /** True when every attempt failed, so the review can show `tags_failed`. */
  failed: boolean;
};

const RETRY_DELAY_MS = 800;

/**
 * Name the tags of a structured import.
 *
 * A schema.org page names its own keywords, category and cuisine, but a tag is
 * a property of the dish and no page owns it. The source words are never used:
 * the model names the tags the way it does for a video, from the recipe alone.
 *
 * The answer goes through the same guard as every tag, so a word without a
 * genus stays out. A failed call retries once; a second failure leaves the
 * recipe without tags, fails nothing, and reports `failed` so the review can
 * offer the suggestion panel instead of an empty list with no reason.
 */
export async function nameDraftTags(
  draft: Record<string, unknown>,
  loadProvider: () => AiProvider,
  options?: { retryDelayMs?: number },
): Promise<TagResult> {
  const title = typeof draft.title === "string" ? draft.title : "";
  const description = typeof draft.description === "string" ? draft.description : null;
  const ingredients = draftWords(draft.ingredients);
  const steps = draftWords(draft.steps);
  if (!title && ingredients.length === 0 && steps.length === 0) return { draft, failed: false };

  const delay = options?.retryDelayMs ?? RETRY_DELAY_MS;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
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
      return { draft: { ...draft, tags: result.newTags }, failed: false };
    } catch {
      // One more attempt, then the review shows the failure.
    }
  }
  return { draft, failed: true };
}
