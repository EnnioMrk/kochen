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
  detectBakingWithScale,
  durationFromStepText,
  estimateServings,
  isAllCapsRow,
  isIngredientSectionHeader,
  isStrongIngredientHeading,
  splitStepText,
  statesTimeOrTemperature,
  type DraftReview,
} from "./import-quality";
import { decodeEntities, parseIngredientLine, roundConverted, unitAliasReading, unitOfAlias, type IngredientLineOptions } from "./ingredient-line";

export type RawDraft = {
  title?: unknown;
  description?: unknown;
  servings?: unknown;
  /** Upper bound of a stated yield range ("6–8"). */
  servingsMax?: unknown;
  ingredients?: unknown;
  steps?: unknown;
  tags?: unknown;
  sourceLang?: unknown;
  /** The yield as the source wrote it when it is a range ("6–8"). */
  servingsNote?: unknown;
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


export function normalizeUnit(value: unknown): string | null {
  return unitOfAlias(value);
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

/** The yield as the source states it: "Serves 4", "Makes 7", "6–8 porsjoner". */
export type ServingsReading = { servings: number; range: [number, number] | null };

const SERVINGS_RANGE = /(\d+)\s*(?:[-–—~～]|\bto\b|\bbis\b|à|\ba\b)\s*(\d+)/;
/** "4 kişilik", "8 Personen", "12 servings": the number stands in front. */
const SERVINGS_BEFORE =
  /(\d+)\s*(?:ki(?:ş|s)ilik|personen|personnes|persone|personas|porciones|porsjoner|portioner|servings?|portions?|pessoas|annosta|stueck|stück)/;
/** "Serves 4", "Makes 7 little puddings", "Für 4": the number follows. */
const SERVINGS_AFTER = /(?:serves?|makes?|portions?|ergibt|für|for)\s*(\d+)/;
const SERVINGS_LEADING = /^\s*(\d+)/;

/**
 * A number in front of one of these is a measure, not a count of portions:
 * "250 g", "2 Stunden", "26 cm", "180 Grad". The word must end there, so
 * "1 Liter" is caught and "1 Linsencurry" is not.
 */
const MEASURE_AFTER =
  /^\s*(?:g|gr|gramm|grams?|kg|mg|ml|l|cl|dl|liter|litre|milliliter|cm|mm|m|°c|°f|grad|celsius|fahrenheit|min|mins|minuten|minutes|std|stunden?|hours?|hrs?|sek|sekunden|seconds?|tage?|days?|wochen?|weeks?)\b/;
/** "1 Springform", "2 Gläser": a container holds food, it is no portion count. */
const CONTAINER_AFTER =
  /^\s*(?:form|springform|backform|kastenform|blech|glas|gläser|glaeser|dose|dosen|topf|pfanne|becher|tiegel|schüssel|schuessel|kanne|flasche|flaschen|tüte|tuete|beutel|packung|packungen)\b/;
/** "250–300 g", "2–3 Stunden": a measure range is no yield at all. */
const LEADING_MEASURE =
  /^\s*\d+\s*(?:[-–—]\s*\d+\s*)?(?:g|gr|gramm|kg|mg|ml|l|cl|dl|liter|cm|mm|°c|°f|grad|min|mins|minuten|std|stunden?|sekunden?|tage?)\b/;

/**
 * Read a stated yield. A number is a number; text is read for the count it
 * names in any of the source languages. A range keeps its lower bound and
 * reports the span, so the review can say "6–8" instead of silently choosing.
 *
 * A weight, a time, a size or a container is no yield: "250 g" and "1
 * Springform" leave the yield open, and the caller estimates it from the dish.
 */
export function parseServings(value: unknown): ServingsReading | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0
      ? { servings: Math.round(value), range: null }
      : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const reading = parseServings(entry);
      if (reading) return reading;
    }
    return null;
  }
  if (typeof value !== "string") return null;
  const text = decodeEntities(value)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    // "ca 60 st", "about 6": a hedge, not a count.
    .replace(/^(?:ca\.?|circa|approx\.?|about|around|ungef(?:ä|ae)hr|etwa|env(?:iron)?|ongeveer|aprox\.?)\s+/i, "");
  if (!text) return null;

  const range = SERVINGS_RANGE.exec(text);
  if (range) {
    // "250–300 g" is a weight range, not a yield range.
    const afterRange = text.slice((range.index ?? 0) + range[0].length);
    if (!MEASURE_AFTER.test(afterRange)) {
      const low = Number(range[1]);
      const high = Number(range[2]);
      if (Number.isFinite(low) && Number.isFinite(high) && low > 0 && high >= low) {
        return { servings: low, range: [low, high] };
      }
    }
  }
  const found = SERVINGS_BEFORE.exec(text) ?? SERVINGS_AFTER.exec(text);
  if (found) {
    const servings = Number(found[1]);
    if (!Number.isFinite(servings) || servings <= 0) return null;
    return { servings, range: null };
  }
  // A bare number is a yield only when nothing names a measure or a container
  // after it: "4" and "12 Cupcakes" count, "250 g" and "2 Stunden" do not.
  if (LEADING_MEASURE.test(text)) return null;
  const leading = SERVINGS_LEADING.exec(text);
  if (leading) {
    const after = text.slice(leading[0].length);
    if (MEASURE_AFTER.test(after) || CONTAINER_AFTER.test(after)) return null;
    const servings = Number(leading[1]);
    if (!Number.isFinite(servings) || servings <= 0) return null;
    return { servings, range: null };
  }
  return null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = decodeEntities(value).replace(/[\u00a0\u2007\u202f\u3000]/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
  return text ? text.slice(0, max) : null;
}

/** A number with a cooking unit: the mark of a source that states amounts. */
const AMOUNT_IN_SOURCE =
  /\d+(?:[.,]\d+)?\s*(?:g|kg|mg|ml|cl|dl|l|tl|el|tsp|tbsp|cup|cups|oz|lb|lbs|gram|grams|gramm|gramos|gramów|gramas|ounce|pound|tassen?|prise|prisen|pinch|dose|dosen|can|cans|zehe|zehen|clove|cloves|scheibe|scheiben|slice|slices|stück|stueck|pkg|packung|ss|msk|tsk|krm)\b/i;
const AMOUNT_IN_SOURCE_ALL = new RegExp(AMOUNT_IN_SOURCE.source, "gi");

/**
 * Does the source state amounts at all? A page that names three or more
 * number-with-unit pairs has quantities; a draft without amounts then lost
 * them. A source that gives none ("1 Prise Salz" only) stays quiet.
 */
function sourceStatesAmounts(rawText: string | null, names: string[]): boolean {
  if (rawText) {
    if ((rawText.match(AMOUNT_IN_SOURCE_ALL) ?? []).length >= 3) return true;
  }
  if (!rawText || names.length === 0) return false;
  const flat = rawText.toLowerCase();
  for (const name of names.slice(0, 30)) {
    const word = name
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .find((part) => part.length >= 4);
    if (!word) continue;
    const at = flat.indexOf(word);
    if (at < 0) continue;
    const window = flat.slice(Math.max(0, at - 60), at + word.length + 60);
    if (AMOUNT_IN_SOURCE.test(window)) return true;
  }
  return false;
}

const GERMAN_WORDS =
  /\b(?:der|die|das|den|dem|des|und|mit|für|von|vom|im|zum|zur|bei|aus|nach|oder|auch|sowie|ist|sind|wird|werden|ein|eine|einen|einem|einer|nicht|noch|dann|als|auf)\b/gi;
const FOREIGN_WORDS =
  /\b(?:the|and|with|for|of|to|from|this|that|then|until|pour|avec|dans|une|aux|los|las|con|para|del|och|med|av|på|og|til|het|van|een|il|della|delle|nella|el|la|les|des|de|y)\b/gi;

/**
 * A cheap language check for the draft text. German function words decide: two
 * of them against fewer foreign ones, or one in a text with no foreign word.
 * Umlauts alone are no mark, because Swedish and Finnish share them. A title
 * without function words counts as not German, which the caller only uses for
 * a warning.
 */
export function looksGerman(text: string): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  const germanWords = (text.match(GERMAN_WORDS) ?? []).length;
  const foreignWords = (text.match(FOREIGN_WORDS) ?? []).length;
  // Swedish and Finnish share the umlauts, so they are not a German mark on
  // their own. German function words decide; one word needs a clean text.
  if (germanWords >= 2) return germanWords > foreignWords;
  if (germanWords === 1) return foreignWords === 0;
  return false;
}

/**
 * A positive mark of another language: at least two foreign function words,
 * and more of them than German ones. "Mehl, Zucker, Eier" and "Verrühren.
 * Backen." carry no function word at all, so they are no evidence of a foreign
 * language either. A caller that must decide takes this as "yes, foreign",
 * never as the absence of German.
 */
export function looksForeign(text: string): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  const germanWords = (text.match(GERMAN_WORDS) ?? []).length;
  const foreignWords = (text.match(FOREIGN_WORDS) ?? []).length;
  return foreignWords >= 2 && foreignWords > germanWords;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * A "cup" holds 240 ml in the US and 250 ml in the UK, Australia and other
 * metric countries. A page in another language that writes "cup" copies a US
 * source, so the US size stays.
 */
export function cupMlFor(sourceLang: unknown): number | undefined {
  const tag = typeof sourceLang === "string" ? sourceLang.trim().toLowerCase() : "";
  if (!tag.startsWith("en")) return undefined;
  return /^en-(?:gb|au|nz|ie|za|in|sg|my|hk)\b/.test(tag) ? 250 : 240;
}

/** One row as the review names it: no case, no double space. */
/** The row text an entry carries, string or object. */
function rawRowName(raw: unknown): string | null {
  if (typeof raw === "string") return raw.trim() || null;
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const name = item.name ?? item.ingredient ?? item.item;
  return typeof name === "string" && name.trim() ? name : null;
}

function rowKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** A step that states its own duration keeps its words: the parts would share it. */
function hasStatedDuration(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  const item = entry as Record<string, unknown>;
  const stated = item.durationS ?? item.duration;
  if (typeof stated === "number") return Number.isFinite(stated) && stated > 0;
  return typeof stated === "string" && stated.trim().length > 0;
}

function normalizeIngredient(
  raw: unknown,
  position: number,
  options: IngredientLineOptions = {},
  isHeading: (name: string) => boolean = isIngredientSectionHeader,
): Ingredient | null {
  if (typeof raw === "string") {
    // A section heading keeps its colon: the order step needs the raw mark, and
    // the heading leaves the list after the sort.
    if (isHeading(raw)) {
      return { position, amount: null, unit: null, name: raw.trim().slice(0, 200), note: null };
    }
    const parsed = parseIngredientLine(raw, options);
    return parsed && parsed.name ? { ...parsed, position } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  let name = cleanText(item.name ?? item.ingredient ?? item.item, 200);
  if (!name) return null;
  const unitText =
    typeof (item.unit ?? item.einheit) === "string"
      ? String(item.unit ?? item.einheit).trim().slice(0, 40)
      : null;
  const reading = unitAliasReading(unitText, options.cupMl);
  const knownUnit = reading?.unit ?? null;
  let amount = parseAmount(item.amount ?? item.menge ?? item.quantity);
  // "8 oz" and "2 cup" carry a conversion factor: the amount must follow it.
  if (amount !== null && reading?.factor !== undefined) {
    amount = roundConverted(amount * reading.factor, reading.unit);
  }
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

/** Steps and names drop markup: a wiki link keeps its text, a note its words. */
function cleanStepText(raw: string): string {
  return decodeEntities(raw.replace(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, "$1"))
    .replace(/[\u00a0\u2007\u202f\u3000]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeStep(
  raw: unknown,
  position: number,
  bareScale?: "C" | "F" | null,
): RecipeStep | null {
  if (typeof raw === "string") {
    const text = convertTemperaturesToCelsius(cleanStepText(raw), bareScale);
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
  const text = convertTemperaturesToCelsius(cleaned, bareScale);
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
export function normalizeDraft(
  raw: RawDraft,
  options?: { visibility?: Visibility; review?: DraftReview | null },
): NormalizedDraft {
  const warnings: string[] = [];
  const title = cleanText(raw.title, 200);
  if (!title) warnings.push("titel_fehlt");

  const sourceLang = typeof raw.sourceLang === "string" ? raw.sourceLang.slice(0, 16) : null;
  const language = sourceLang ? sourceLang.toLowerCase().slice(0, 2) : null;
  const lineOptions: IngredientLineOptions = { cupMl: cupMlFor(sourceLang) };
  const review = options?.review ?? null;
  const bareScale = review?.ovenScale ?? null;

  // A row the rule calls a heading stays a heading unless the review read it
  // as food. A plain-words heading ("FOR THE SALAD") is certain and stays one;
  // the review never drops a row, so a wrong answer cannot lose an ingredient.
  // A weak heading is a row of capitals that names a group ("TEIG"). That
  // reading holds only when the list itself writes its items in capitals: in a
  // mixed list ("500 g Spaghetti", "SAUCE", "50 g Parmesan") an all-caps row is
  // more likely a bought item, and a lost ingredient is worse than a kept row.
  const rawIngredients = asArray(raw.ingredients);
  const rowNames = rawIngredients.map(rawRowName).filter((name): name is string => !!name);
  const capsListStyle = rowNames.length > 0 && rowNames.every((name) => isAllCapsRow(name.trim().replace(/\s+/g, " ")));
  const weakHeadingRows = rowNames.filter((name) => {
    const text = name.trim().replace(/\s+/g, " ");
    return isIngredientSectionHeader(text) && !isStrongIngredientHeading(text);
  }).length;
  // A list that names several groups uses headings; so does a list in capitals.
  // One caps group noun in a mixed list ("500 g Spaghetti", "SAUCE") stays a
  // bought item, because a lost ingredient is worse than a kept row.
  const listUsesHeadings = capsListStyle || weakHeadingRows >= 2;

  const reviewedRows = new Set((review?.ingredientRows ?? []).map(rowKey));
  const isHeading = (name: string): boolean => {
    if (isStrongIngredientHeading(name)) return true;
    if (!listUsesHeadings) return false;
    return isIngredientSectionHeader(name) && !reviewedRows.has(rowKey(name));
  };
  const ingredients: Ingredient[] = [];
  rawIngredients.slice(0, MAX_INGREDIENTS).forEach((entry) => {
    const item = normalizeIngredient(entry, ingredients.length, lineOptions, isHeading);
    if (item) ingredients.push(item);
  });
  if (rawIngredients.length > MAX_INGREDIENTS) warnings.push("zu_viele_zutaten");

  // One step carries one action. A step splits only when two of its actions
  // each carry their own time or temperature; preparation (wash, dry, salt)
  // stays with the action it serves. The content check reads the actions; the
  // rule (sentence end, strong join) is the floor when no answer came.
  const rawSteps = asArray(raw.steps);
  const steps: RecipeStep[] = [];
  const reviewedParts = new Map((review?.stepParts ?? []).map((entry) => [entry.index, entry.parts]));
  rawSteps.slice(0, MAX_STEPS).forEach((entry, entryIndex) => {
    const item = normalizeStep(entry, steps.length, bareScale);
    if (!item) return;
    const fromReview = reviewedParts.get(entryIndex);
    const split = fromReview && fromReview.length > 1 ? fromReview : splitStepText(item.text);
    // A step that states its own duration keeps its words, and a split needs
    // two actions with a setting of their own.
    const splitHoldsSettings = split.length > 1 && split.filter(statesTimeOrTemperature).length >= 2;
    const parts = hasStatedDuration(entry) || !splitHoldsSettings ? [item.text] : split;
    for (const part of parts) {
      if (steps.length >= MAX_STEPS) return;
      steps.push({
        ...item,
        text: part,
        durationS: part === item.text ? item.durationS : durationFromStepText(part),
        position: steps.length,
      });
    }
  });
  if (rawSteps.length > MAX_STEPS) warnings.push("zu_viele_schritte");

  // Cooks work through the ingredients in the order the steps need them.
  // The sort stays inside a section, then the section heading itself leaves the
  // list: it names a group, not an ingredient.
  // The source order is the author's order: keep it. A heading names a group,
  // not an ingredient, so it leaves the list.
  const orderedIngredients = ingredients
    .filter((item) => !isHeading(item.name))
    .map((item, index) => ({ ...item, position: index }));

  // Never a silent 4. The source's own yield wins; without one, the reviewer's
  // reading of the dish wins; the work estimate is the floor.
  const servingsReading = parseServings(raw.servings);
  const noteReading = typeof raw.servingsNote === "string" ? parseServings(raw.servingsNote) : null;
  const statedMax =
    typeof raw.servingsMax === "number" && Number.isFinite(raw.servingsMax)
      ? Math.round(raw.servingsMax)
      : null;
  const rangeMax = servingsReading?.range?.[1] ?? noteReading?.range?.[1] ?? statedMax;
  const servingsRaw = servingsReading?.servings ?? null;
  const reviewedServings =
    review?.servings !== null && review?.servings !== undefined && Number.isFinite(review.servings)
      ? Math.round(review.servings)
      : null;
  const servingsEstimated = servingsRaw === null;
  const servings =
    servingsRaw !== null && servingsRaw >= 1
      ? Math.min(100, Math.max(1, Math.round(servingsRaw)))
      : reviewedServings !== null && reviewedServings >= 1 && reviewedServings <= 100
        ? reviewedServings
        : estimateServings(orderedIngredients, steps);
  // A range keeps the upper bound. One number stays the default.
  const servingsMax =
    !servingsEstimated && rangeMax !== null && rangeMax > servings && rangeMax <= 100
      ? rangeMax
      : null;

  const rawText = cleanText(raw.rawText, 200_000);
  const transcript = cleanText(raw.transcript, 200_000);
  // A temperature that is only spoken lives in the transcript, not in a step.
  // The page body is never scanned: a passing mention of "180 °C" in an
  // article is not a baking setting.
  const baking = detectBakingWithScale(
    bareScale,
    ...steps.map((step) => step.text),
    transcript ?? "",
  );

  const ing = orderedIngredients;
  if (ing.length >= 4) {
    const withoutAmount = ing.filter((item) => item.amount === null).length;
    if (withoutAmount / ing.length > 0.5 && sourceStatesAmounts(rawText, ing.map((item) => item.name))) {
      warnings.push("zutaten_ohne_menge");
    }
  }

  const description = cleanText(raw.description, 4000);
  const draftText = [
    title ?? "",
    description ?? "",
    ...ing.slice(0, 20).map((item) => item.name),
    ...steps.slice(0, 10).map((step) => step.text.slice(0, 200)),
  ].join("\n");
  // "Not German" needs a reason: a declared non-German source, or a text that
  // shows foreign words. An ingredient list without a function word is German
  // as much as anything else, so it raises no warning.
  const declaredForeign = language !== null && language !== "de";
  if (
    draftText.trim().length > 0 &&
    !looksGerman(draftText) &&
    (declaredForeign || looksForeign(draftText))
  ) {
    warnings.push("uebersetzung_fehlt");
  }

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

  const asksForScreenshot = orderedIngredients.length === 0 && steps.length === 0;
  if (asksForScreenshot) warnings.push("kein_rezept_gefunden");

  const candidate = {
    title: title ?? "",
    description: description ? convertTemperaturesToCelsius(description, bareScale) : null,
    servings,
    servingsMax,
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
