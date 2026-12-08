import type { ExtractionInput } from "@rezeptor/ai";
import { JobFailure } from "../errors";
import {
  fetchPage,
  parseRecipeJsonLd,
  parseRecipeMicrodata,
  recipeText,
  type FetchedPage,
} from "../fetch-source";
import { traceStep, type StepTrace } from "./timing";

export type LinkMaterial = {
  /** Parsed schema.org recipe; no model call needed. */
  jsonLd: { draft: Record<string, unknown>; sourceLang: string | null } | null;
  /** Model input when JSON-LD is missing. */
  extraction: ExtractionInput | null;
  rawText: string;
  sourceUrl: string;
  /** German sentences the member must see with the draft. */
  warnings: string[];
};

function archiveWarning(archivedAt: string | undefined): string {
  const date =
    archivedAt && /^\d{8}/.test(archivedAt)
      ? `${archivedAt.slice(6, 8)}.${archivedAt.slice(4, 6)}.${archivedAt.slice(0, 4)}`
      : null;
  return date
    ? `Die Seite hat den Import blockiert. Der Entwurf stammt aus einer Archivkopie vom ${date}. Bitte prüfe, ob das Rezept noch aktuell ist.`
    : "Die Seite hat den Import blockiert. Der Entwurf stammt aus einer Archivkopie. Bitte prüfe, ob das Rezept noch aktuell ist.";
}

function fetchWarnings(page: FetchedPage): string[] {
  return page.via === "archive" ? [archiveWarning(page.archivedAt)] : [];
}

/**
 * A text under this length is a weak source: it may still hold the recipe, but
 * the member must check the draft against the page. A full recipe article
 * normally passes 1,500 characters.
 */
export const WEAK_SOURCE_CHARS = 1_500;

export function isWeakSourceText(text: string): boolean {
  return text.length < WEAK_SOURCE_CHARS;
}

/**
 * Fetch the page, prefer its JSON-LD recipe, fall back to Readability text.
 * The raw text is kept for the recipe record. A site that blocks the plain
 * fetch is read by a browser and then from a web archive, so a public recipe
 * page still imports.
 */
export async function prepareLink(url: string, trace?: StepTrace): Promise<LinkMaterial> {
  const page = await traceStep(trace, "fetch", () => fetchPage(url, { fallback: true }));
  const parsed = await traceStep(trace, "read", () => ({
    // Microdata is exact too; it covers older pages without ld+json.
    jsonLd:
      parseRecipeJsonLd(page.html, page.finalUrl) ??
      parseRecipeMicrodata(page.html, page.finalUrl),
    readable: recipeText(page.html, page.finalUrl),
  }));
  const jsonLd = parsed.jsonLd;
  const readable = parsed.readable;
  const warnings = fetchWarnings(page);

  if (jsonLd) {
    return {
      jsonLd: { draft: jsonLd.draft, sourceLang: jsonLd.sourceLang },
      extraction: null,
      rawText: jsonLd.rawText || readable,
      sourceUrl: page.finalUrl,
      warnings,
    };
  }

  if (readable.length < 40) {
    throw new JobFailure(
      "extraction_failed",
      "Auf der Seite wurde kein lesbarer Rezepttext gefunden.",
    );
  }
  // A thin text is a weak source: the draft can still be right, but the
  // member must check it against the page instead of trusting it.
  if (isWeakSourceText(readable)) warnings.push("quelle_schwach");

  return {
    jsonLd: null,
    extraction: { text: readable, url: page.finalUrl },
    rawText: readable,
    sourceUrl: page.finalUrl,
    warnings,
  };
}
