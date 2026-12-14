/**
 * Why one result sits where it does, for the card under the search field.
 *
 * The confidence is the share of the wish a recipe matches. It shows only when
 * the match is not perfect, so a weaker hit does not look equal to a strong
 * one. A named similar recipe adds its own similarity. A similar wish alone
 * carries the same number twice, so the second stays out.
 */
export function matchNote(
  confidence: number | undefined,
  similarity: number | undefined,
  shared: string[] | undefined,
): string | undefined {
  const parts: string[] = [];
  const sameAsSimilarity =
    typeof confidence === "number" &&
    typeof similarity === "number" &&
    Math.abs(confidence - similarity) < 0.005;
  if (typeof confidence === "number" && confidence < 0.999 && !sameAsSimilarity) {
    parts.push(`Passung ${Math.round(confidence * 100)} %`);
  }
  if (typeof similarity === "number") {
    parts.push(`Ähnlichkeit ${Math.round(similarity * 100)} %`);
  }
  if (shared && shared.length > 0) parts.push(`teilt ${shared.join(", ")}`);
  return parts.length === 0 ? undefined : parts.join(" · ");
}
