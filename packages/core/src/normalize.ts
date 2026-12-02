import { RecipeInput } from "@rezeptor/contracts";
import {
  TAG_GENUS_DEFAULT_MAX,
  TAG_GENUS_MAX,
  normalizeTagName,
  tagGenus,
  tagGenusLabel,
  type TagGenus,
} from "./tags";
import type { Ingredient, RecipeInput as RecipeInputType, RecipeStep, Visibility } from "@rezeptor/contracts";
import {
  convertTemperaturesToCelsius,
  detectBaking,
  durationFromStepText,
  estimateServings,
  orderByFirstStepMention,
} from "./import-quality";

export type RawDraft = {
  title?: unknown;
  description?: unknown;
  servings?: unknown;
  ingredients?: unknown;
  steps?: unknown;
  tags?: unknown;
  sourceLang?: unknown;
  sourceType?: unknown;
  sourceUrl?: unknown;
  rawText?: unknown;
  transcript?: unknown;
};

export type NormalizedDraft = {
  recipe: RecipeInputType;
  warnings: string[];
  asksForScreenshot: boolean;
  /** True when `recipe.servings` was estimated because the source did not state one. */
  servingsEstimated: boolean;
  sourceLang: string | null;
};

const UNIT_ALIASES: Record<string, string> = {
  g: "g", gr: "g", gramm: "g", grams: "g", gram: "g",
  kg: "kg", kilogramm: "kg", kilo: "kg",
  ml: "ml", milliliter: "ml", millilitre: "ml", mls: "ml",
  l: "l", liter: "l", litre: "l",
  tl: "tl", tsp: "tl", teeloeffel: "tl", "teelöffel": "tl", teaspoon: "tl",
  el: "el", tbsp: "el", essloeffel: "el", "esslöffel": "el", tablespoon: "el",
  stueck: "stueck", "stück": "stueck", st: "stueck", piece: "stueck", pieces: "stueck", pcs: "stueck",
  prise: "prise", prisen: "prise", pinch: "prise", pinches: "prise",
  bund: "bund", bunch: "bund",
  dose: "dose", dosen: "dose", can: "dose", cans: "dose",
  packung: "packung", packungen: "packung", pack: "packung", package: "packung",
  zehe: "zehe", zehen: "zehe", clove: "zehe", cloves: "zehe",
  scheibe: "scheibe", scheiben: "scheibe", slice: "scheibe", slices: "scheibe",
  tasse: "tasse", tassen: "tasse", cup: "tasse", cups: "tasse",
};

export function normalizeUnit(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/\.$/, "");
  return UNIT_ALIASES[key] ?? null;
}

/** Parse "1/2", "1,5", "1 1/2", "½", "ca. 200". Never NaN. */
export function parseAmount(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  let text = value.trim().toLowerCase().replace(/^ca\.?\s*/, "").replace(/\s+/g, " ");
  text = text.replace(",", ".");
  const glyphs: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
  for (const [glyph, amount] of Object.entries(glyphs)) {
    if (text.includes(glyph)) {
      text = text.replace(glyph, ` ${amount} `);
    }
  }
  text = text.trim();
  const mixed = text.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const whole = Number(mixed[1]);
    const num = Number(mixed[2]);
    const den = Number(mixed[3]);
    if (den > 0) return whole + num / den;
  }
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const den = Number(fraction[2]);
    return den > 0 ? Number(fraction[1]) / den : null;
  }
  const number = text.match(/^(\d+(?:\.\d+)?)/);
  if (number) {
    const parsed = Number(number[1]);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const GLYPHS: Record<string, number> = {
  "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125,
};

/** "ca. 200", "1 1/2", "1/2", "2-3", "½", "200" in front of an ingredient line. */
const LEADING_AMOUNT =
  /^(?:ca\.?\s*)?(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])\s*([½¼¾⅓⅔⅛])?(?:\s*[-–—]\s*\d+(?:[.,]\d+)?)?\s*/i;

const UNIT_TOKEN = /^([A-Za-zÄÖÜäöüß]+)\.?(?=\s|$)/;

/** Drop a trailing parenthetical sub-amount such as "(400 g)". Nothing else. */
function stripTrailingSubAmount(name: string): string {
  const match = /^(.*?)\s*\(([^()]{1,40})\)\s*$/.exec(name);
  if (!match) return name;
  const inner = (match[2] ?? "").trim();
  if (!/^(?:ca\.?\s*)?[\d½¼¾⅓⅔⅛]/.test(inner)) return name;
  const head = (match[1] ?? "").trim();
  return head || name;
}

/**
 * Parse one plain ingredient line the way recipe sources write it:
 * "200 g Mehl", "2 Äpfel", "1/2 TL Salz", "1 Dose Tomaten (400 g)",
 * "2-3 Äpfel", "200g Mehl", "Salz", "1 Prise Salz", "1 1/2 Tassen Milch".
 *
 * A leading amount is read first (a range keeps its lower number), then a
 * known unit. No unit is ever invented: an amount without a named unit counts
 * as "stueck", an unknown unit word stays part of the name, and a line
 * without an amount keeps no unit at all.
 */
function parseIngredientLine(raw: string): Ingredient | null {
  const line = raw.replace(/\s+/g, " ").trim();
  if (!line) return null;

  const amountMatch = LEADING_AMOUNT.exec(line);
  let amount: number | null = null;
  let rest = line;
  if (amountMatch) {
    amount = parseAmount(amountMatch[1]);
    const glyph = amountMatch[2];
    if (amount !== null && glyph && GLYPHS[glyph] !== undefined) amount += GLYPHS[glyph] as number;
    rest = line.slice(amountMatch[0].length).trim();
  }
  if (amount === null) rest = line;

  let unit: string | null = null;
  let name = rest;
  if (amount !== null) {
    const unitMatch = UNIT_TOKEN.exec(rest);
    const known = unitMatch ? normalizeUnit(unitMatch[1]) : null;
    if (known) {
      unit = known;
      name = rest.slice(unitMatch![0].length).trim();
    } else {
      // No known unit named: a bare count, the unknown word stays in the name.
      unit = "stueck";
      name = rest;
    }
  }
  name = stripTrailingSubAmount(name).trim() || line;
  return {
    position: 0,
    amount,
    unit: unit as Ingredient["unit"],
    name: name.slice(0, 200),
    note: null,
  };
}

function normalizeIngredient(raw: unknown, position: number): Ingredient | null {
  if (typeof raw === "string") {
    const parsed = parseIngredientLine(raw);
    return parsed ? { ...parsed, position } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  let name = cleanText(item.name ?? item.ingredient ?? item.item, 200);
  if (!name) return null;
  const unitText =
    typeof (item.unit ?? item.einheit) === "string"
      ? String(item.unit ?? item.einheit).trim().slice(0, 40)
      : null;
  const knownUnit = normalizeUnit(unitText);
  const amount = parseAmount(item.amount ?? item.menge ?? item.quantity);
  if (unitText && !knownUnit && !name.toLowerCase().includes(unitText.toLowerCase())) {
    // An unknown unit word carries information: keep it in the name text.
    name = `${unitText} ${name}`.trim().slice(0, 200);
  }
  const note = cleanText(item.note ?? item.hinweis, 300);
  return {
    position,
    amount,
    // No unit without an amount; an amount without a known unit is a bare count.
    unit: (amount === null ? null : (knownUnit ?? "stueck")) as Ingredient["unit"],
    name,
    note,
  };
}

function normalizeStep(raw: unknown, position: number): RecipeStep | null {
  if (typeof raw === "string") {
    const text = convertTemperaturesToCelsius(raw.trim());
    if (!text) return null;
    return {
      position,
      text: text.slice(0, 4000),
      // Only when the source states a duration in the text.
      durationS: durationFromStepText(text),
    };
  }
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const cleaned = cleanText(item.text ?? item.step ?? item.instruction ?? item.description, 4000);
  if (!cleaned) return null;
  const text = convertTemperaturesToCelsius(cleaned);
  let durationS: number | null = null;
  if (typeof item.durationS === "number" && item.durationS > 0) durationS = Math.round(item.durationS);
  else if (typeof item.duration === "number" && item.duration > 0) durationS = Math.round(item.duration * 60);
  else if (typeof item.duration === "string") {
    const minutes = parseAmount(item.duration);
    if (minutes) durationS = Math.round(minutes * 60);
  }
  // A model duration always wins; the text only fills the gap.
  if (durationS === null) durationS = durationFromStepText(text);
  return { position, text, durationS };
}

const MAX_INGREDIENTS = 200;
const MAX_STEPS = 100;
/** The schema bound from RecipeInput, not a taste limit. */
const MAX_TAGS = 30;
/** A tag below this fit is not a tag of this recipe. */
export const MIN_TAG_CONFIDENCE = 0.6;
/** How many weak tags the form may offer. */
const MAX_SUGGESTIONS = 20;

/** Fold one word so a tag can be compared with an ingredient name. */
function foldWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss")
    .replace(/(en|er|es|e|n|s)$/, "");
}

function words(value: string): string[] {
  return value.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * A model tag arrives as {name, genus, confidence}. Plain text is allowed for a
 * source that already wrote the tag (a page keyword) and carries no genus.
 */
export type TagEntry = { name: string; genus: TagGenus | null; confidence: number };

export function tagEntry(raw: unknown): TagEntry | null {
  if (typeof raw === "string") return { name: raw, genus: null, confidence: 1 };
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const name =
    typeof item.name === "string"
      ? item.name
      : typeof item.tag === "string"
        ? item.tag
        : typeof item.label === "string"
          ? item.label
          : null;
  if (!name) return null;
  const given = item.confidence ?? item.sicherheit ?? item.score;
  const number = typeof given === "number" ? given : typeof given === "string" ? Number.parseFloat(given) : 1;
  return {
    name,
    genus: tagGenus(item.genus ?? item.gattung),
    confidence: Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 1,
  };
}

/**
 * Tags name the place of a dish, never an ingredient.
 * A tag that only repeats an ingredient line carries no meaning, and a tag
 * that does not really fit is dropped. The strongest tag comes first.
 */
export function cleanTags(raw: unknown, ingredientNames: string[]): string[] {
  return cleanTagEntries(raw, ingredientNames).map((tag) => tag.name);
}

/** Kept tags plus the weak ones the member may still add. */
export type TagPlan = {
  kept: TagEntry[];
  suggestions: Array<{ name: string; genus: TagGenus | null; confidence: number }>;
};

/** The same filter, but each kept tag keeps the fit it stated. */
export function cleanTagEntries(
  raw: unknown,
  ingredientNames: string[],
  options?: { requireGenus?: boolean },
): TagEntry[] {
  return tagPlan(raw, ingredientNames, options).kept;
}

/**
 * One answer per question. The strongest tag of a genus wins; the kitchen and
 * the occasion may keep a second one. A genus without a cap takes one only.
 */
function limitByGenus(entries: TagEntry[]): TagEntry[] {
  const used = new Map<TagGenus, number>();
  const kept: TagEntry[] = [];
  for (const entry of entries) {
    if (!entry.genus) continue;
    const max = TAG_GENUS_MAX[entry.genus] ?? TAG_GENUS_DEFAULT_MAX;
    const count = used.get(entry.genus) ?? 0;
    if (count >= max) continue;
    used.set(entry.genus, count + 1);
    kept.push(entry);
  }
  return kept;
}

/**
 * A tag the model found but is not sure about: never applied, always offered.
 *
 * A tag without a genus answers no question, so it cannot be shown under a
 * theme and lands in "Weitere". Such a tag is dropped, never stored. An older
 * dataset that predates the taxonomy can opt out, so a cleanup run reports
 * those tags instead of deleting them by accident.
 */
export function tagPlan(
  raw: unknown,
  ingredientNames: string[],
  options?: { requireGenus?: boolean },
): TagPlan {
  const requireGenus = options?.requireGenus ?? true;
  const ingredientWords = new Set(
    ingredientNames.flatMap((name) => words(name).map(foldWord)).filter((word) => word.length >= 3),
  );
  const kept = new Map<string, TagEntry>();
  const weak = new Map<string, TagEntry>();
  for (const entry of asArray(raw)) {
    const parsed = tagEntry(entry);
    if (!parsed) continue;
    const tag = normalizeTagName(parsed.name);
    if (!tag) continue;
    const tagWords = words(tag);
    if (tagWords.length > 0 && tagWords.every((word) => ingredientWords.has(foldWord(word)))) continue;
    const before = kept.get(tag);
    // A stated genus wins over an empty one from an older source.
    const value: TagEntry = {
      name: tag,
      genus: parsed.genus ?? before?.genus ?? null,
      confidence: Math.max(before?.confidence ?? 0, parsed.confidence),
    };
    if (requireGenus && !value.genus) continue;
    if (value.confidence >= MIN_TAG_CONFIDENCE) {
      kept.set(tag, value);
      weak.delete(tag);
    } else if (!kept.has(tag)) {
      weak.set(tag, value);
    }
  }
  const ordered = [...kept.values()].sort((a, b) => b.confidence - a.confidence);
  const chosen = requireGenus ? limitByGenus(ordered) : ordered;
  return {
    kept: chosen.slice(0, MAX_TAGS),
    suggestions: [...weak.values()].sort((a, b) => b.confidence - a.confidence).slice(0, MAX_SUGGESTIONS),
  };
}

/**
 * Turn one loose AI or user draft into the fixed recipe shape.
 * German only is enforced by the caller; this step is language neutral.
 */
export function normalizeDraft(raw: RawDraft, options?: { visibility?: Visibility }): NormalizedDraft {
  const warnings: string[] = [];
  const title = cleanText(raw.title, 200);
  if (!title) warnings.push("titel_fehlt");

  const rawIngredients = asArray(raw.ingredients);
  const ingredients: Ingredient[] = [];
  rawIngredients.slice(0, MAX_INGREDIENTS).forEach((entry) => {
    const item = normalizeIngredient(entry, ingredients.length);
    if (item) ingredients.push(item);
  });
  if (rawIngredients.length > MAX_INGREDIENTS) warnings.push("zu_viele_zutaten");

  const rawSteps = asArray(raw.steps);
  const steps: RecipeStep[] = [];
  rawSteps.slice(0, MAX_STEPS).forEach((entry) => {
    const item = normalizeStep(entry, steps.length);
    if (item) steps.push(item);
  });
  if (rawSteps.length > MAX_STEPS) warnings.push("zu_viele_schritte");

  // Cooks work through the ingredients in the order the steps need them.
  const orderedIngredients = orderByFirstStepMention(ingredients, steps);

  // Never a silent 4: estimate from the draft and say that it is an estimate.
  const servingsRaw = parseAmount(raw.servings);
  const servingsEstimated = servingsRaw === null;
  const servings =
    servingsRaw !== null && servingsRaw >= 1
      ? Math.min(100, Math.max(1, Math.round(servingsRaw)))
      : estimateServings(orderedIngredients, steps);

  const rawText = cleanText(raw.rawText, 200_000);
  const transcript = cleanText(raw.transcript, 200_000);
  // A temperature that is only spoken lives in the transcript, not in a step.
  const baking = detectBaking(
    ...steps.map((step) => step.text),
    rawText ?? "",
    transcript ?? "",
  );

  const plan = tagPlan(raw.tags, orderedIngredients.map((item) => item.name));
  const tagEntries = plan.kept;
  const tags = tagEntries.map((tag) => tag.name);
  const tagWeights = Object.fromEntries(tagEntries.map((tag) => [tag.name, tag.confidence]));
  const tagGenera = Object.fromEntries(
    tagEntries.filter((tag) => tag.genus).map((tag) => [tag.name, tag.genus as TagGenus]),
  );
  const tagSuggestions = plan.suggestions.map((tag) => ({
    name: tag.name,
    theme: tag.genus ? tagGenusLabel(tag.genus) : null,
    confidence: tag.confidence,
  }));

  const sourceLang = typeof raw.sourceLang === "string" ? raw.sourceLang.slice(0, 16) : null;
  const asksForScreenshot = orderedIngredients.length === 0 && steps.length === 0;
  if (asksForScreenshot) warnings.push("kein_rezept_gefunden");

  const description = cleanText(raw.description, 4000);

  const candidate = {
    title: title ?? "",
    description: description ? convertTemperaturesToCelsius(description) : null,
    servings,
    bakingTemperature: baking.bakingTemperature,
    bakingTime: baking.bakingTime,
    ingredients: orderedIngredients.map((item, index) => ({ ...item, position: index })),
    steps: steps.map((item, index) => ({ ...item, position: index })),
    sourceType: "text" as const,
    sourceUrl: null,
    rawText,
    transcript,
    originalLang: sourceLang,
    visibility: options?.visibility ?? ("friends" as Visibility),
    tagNames: tags,
    tagWeights,
    tagGenera,
    tagSuggestions,
  };

  // Last line of defense: the contract stays valid even for a broken model answer.
  const parsed = RecipeInput.safeParse(candidate);
  if (!parsed.success) {
    warnings.push("schema_reparatur");
    return {
      recipe: {
        ...candidate,
        title: candidate.title || "Unbenanntes Rezept",
      },
      warnings: [...new Set([...warnings, ...parsed.error.issues.map((i) => `feld:${i.path.join(".")}`)])],
      asksForScreenshot,
      servingsEstimated,
      sourceLang,
    };
  }
  return {
    recipe: parsed.data,
    warnings: [...new Set(warnings)],
    asksForScreenshot,
    servingsEstimated,
    sourceLang,
  };
}
