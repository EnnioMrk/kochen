import type { Ingredient, RecipeStep } from "@rezeptor/contracts";

/* ------------------------------------------------ servings (never a silent 4) */

function countOf(value: readonly unknown[] | number | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  if (Array.isArray(value)) return value.length;
  return 0;
}

/**
 * Estimate portions from the amount of work in the draft.
 *
 * Heuristic: one portion per four "units of work", where a step counts twice
 * (a step is roughly a portion's worth of cooking, an ingredient only a part
 * of one). `clamp(round((ingredients + 2 * steps) / 4), 1, 12)`.
 *
 * The result is only used when the source does not state a serving count, and
 * the caller marks it as estimated. Never returns the old silent 4.
 */
export function estimateServings(
  ingredients: readonly unknown[] | number,
  steps: readonly unknown[] | number,
): number {
  const work = countOf(ingredients) + 2 * countOf(steps);
  const portions = Math.round(work / 4);
  return Math.min(12, Math.max(1, portions));
}

/**
 * The answers of the content check, for the decisions a rule cannot make:
 * whether an all-caps row is a heading or a food, what a bare "degrees" means
 * in this source, and how many portions the whole dish makes.
 *
 * A wrong answer is harmless: it fills only a field the rule would leave
 * empty, or keeps a row the rule would drop. The rules stay the floor.
 */
export type DraftReview = {
  /** Portions the whole dish makes, when the source states none. */
  servings: number | null;
  /** Draft rows that are real ingredients. A row outside the list stays a heading. */
  ingredientRows: string[] | null;
  /** How a bare "degrees" without a scale reads in this source. */
  ovenScale: "C" | "F" | null;
  /** Steps that hold two actions, as the content check read them. */
  stepParts?: Array<{ index: number; parts: string[] }> | null;
};

/* ------------------------------------------------- steps split into actions */

/**
 * The end of one action inside a step, where the next action starts. A
 * sentence end counts, and so does a strong clause join ("…, dann …"), because
 * a step that sears and then bakes carries two durations and two settings.
 * A comma alone stays: "Salz und Pfeffer mischen" is one action.
 */
const STEP_CUT =
  /[.!?]+(?=\s+\p{Lu}|\s+\d)|[,;]\s*(?:dann|danach|anschließend|anschliessend|daraufhin|then|afterwards|next|after that)\b|\s+und\s+dann\b|\s+und\s+(?=\d{1,3}\s*(?:min|mins|minuten?|minutes?|std|stunden?|hours?|hrs?|sek|sekunden?|seconds?)\b)/giu;

/** A dot after one of these is an abbreviation, not a sentence end. */
const ABBREVIATION_END =
  /(?:^|[\s(])(?:z|b|d|u|a|ca|bzw|ggf|evtl|sog|max|min|std|sek|inkl|zzgl|nr|bspw|approx|e\.g|i\.e|usw)\.$/i;

/** The smallest part a split may leave on either side. */
const MIN_STEP_PART = 8;

/**
 * True when the text states a time or a temperature of its own. A step splits
 * only when two of its actions each carry one: "Fisch waschen, tupfen, salzen
 * und 20 Minuten backen" is one step, "5 Minuten anbraten, dann 20 Minuten
 * backen" is two.
 */
export function statesTimeOrTemperature(text: string): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  if (durationFromStepText(text) !== null) return true;
  TEMPERATURE_PATTERN.lastIndex = 0;
  const found = TEMPERATURE_PATTERN.test(text);
  TEMPERATURE_PATTERN.lastIndex = 0;
  return found;
}

/**
 * Cut one step into its actions. The parts keep the words and the order, so
 * each part can carry its own duration and its own baking setting. A step that
 * names no second action stays whole.
 */
export function splitStepText(text: string, limit = 5): string[] {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  // Same length as `clean`: an abbreviation dot becomes a space.
  const masked = maskAbbreviations(clean);
  const cuts: number[] = [];
  STEP_CUT.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STEP_CUT.exec(masked)) !== null) {
    const at = match.index;
    if (at < MIN_STEP_PART) continue;
    if (ABBREVIATION_END.test(masked.slice(0, at))) continue;
    const rest = masked.slice(at).replace(/^[\s,;.!?–—-]+/, "");
    if (rest.length < MIN_STEP_PART) continue;
    cuts.push(at);
    if (cuts.length >= limit - 1) break;
  }
  if (cuts.length === 0) return [clean];
  const parts: string[] = [];
  let from = 0;
  for (const at of cuts) {
    parts.push(clean.slice(from, at));
    from = at;
  }
  parts.push(clean.slice(from));
  return parts
    .map((part, index) => {
      let text = part.replace(/^[\s,;.!?–—-]+/, "");
      // The join word belongs to the cut, not to the action.
      if (index > 0) {
        text = text.replace(
          /^(?:und\s+)?(?:dann|danach|anschließend|anschliessend|daraufhin|then|afterwards|next|after that)\b[\s,]*/i,
          "",
        );
        text = text.replace(/^und\s+(?=\d)/i, "");
      }
      return text.replace(/[\s,;.!?–—-]+$/, "").trim();
    })
    .filter((part) => part.length > 0);
}

/* ------------------------------------------- ingredient order by first mention */

/** Filler words that never identify an ingredient. */
const GENERIC_WORDS = new Set([
  "oder", "und", "etwas", "nach", "sowie", "gerne", "optional", "ca",
]);

/** Unit words, so "200 g" never turns into a mention of the name part "200 g". */
const UNIT_WORDS = new Set([
  "g", "gr", "gramm", "kg", "kilo", "kilogramm", "ml", "milliliter", "l", "liter",
  "tl", "teeloeffel", "teelöffel", "el", "essloeffel", "esslöffel",
  "stueck", "stück", "st", "prise", "prisen", "bund", "dose", "dosen",
  "packung", "packungen", "zehe", "zehen", "scheibe", "scheiben", "tasse", "tassen",
  "min", "minute", "minuten", "sekunde", "sekunden", "stunde", "stunden",
]);

function mentionKeys(name: string): string[] {
  const lower = name.trim().toLowerCase();
  const keys = new Set<string>();
  if (lower.length >= 3) keys.add(lower);
  for (const word of lower.split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 4) continue;
    if (/^\d+$/.test(word)) continue;
    if (UNIT_WORDS.has(word)) continue;
    if (GENERIC_WORDS.has(word)) continue;
    keys.add(word);
  }
  return [...keys];
}

function firstMentionIndex(keys: string[], stepTexts: string[]): number | null {
  // A whole word only: "Reis" must not match "Reise", "Salz" not "Salzburg".
  const patterns = keys.map(
    (key) => new RegExp(`(^|[^\\p{L}\\p{N}])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u"),
  );
  let first: number | null = null;
  for (let index = 0; index < stepTexts.length; index += 1) {
    const text = stepTexts[index] ?? "";
    if (!text) continue;
    if (patterns.some((pattern) => pattern.test(text))) {
      first = index;
      break;
    }
  }
  return first;
}

/** A whole row that names a part of the recipe: "FILLING", "THE BATTER", "TO SERVE". */
const GROUP_HEADING =
  /^(?:the\s+|to\s+)?(?:serve|serving|garnish(?:ing|ed)?|garnering|garnierung|garniture|marinade|topping|streusel|filling|füllung|dough|teig|batter|crust|kruste|icing|frosting|glaze|guss|dressing|dip|decoration|dekor\w*|coating|beleg|belag|boden|nadzienie|polewa|ripieno|impasto|farce|farcie|masse|ganache|buttercreme|sauce|so(?:ss|ß)e|sos|salsa)$/iu;

/**
 * A row that names a group in plain words ("FOR THE SALAD", "Zum Servieren:").
 * This class is certain, so no content check may turn it into an ingredient.
 */
export function isStrongIngredientHeading(name: string): boolean {
  const text = name.trim().replace(/\s+/g, " ");
  if (!text || text.length > 60) return false;
  // A row that starts with an amount is an ingredient, whatever its case.
  if (/^(?:ca\.?\s*)?[\d½¼¾⅓⅔⅛]/.test(text)) return false;
  if (text.endsWith(":") && text.split(" ").length <= 6) return true;
  if (/^(?:garnering|garnish|garnierung|garniture|guarnici[oó]n|guarnizione|garnituur|garnering|topping|streusel)$/i.test(text)) {
    return true;
  }
  return /^(?:for the|for|für die|für den|für|pour la|pour le|pour|para el|para la|para|per la|per il|dla|to serve|to garnish|zum servieren|zum garnieren)\b/i.test(
    text,
  );
}

/**
 * A row that names a group of the list ("FOR THE MARINADE", "Pour la pâte :",
 * "TO SERVE", "Pad Thai sauce:") is a section header, not an ingredient.
 *
 * A single capitalised group noun is the weak class: "TEIG" may be a heading
 * or a bought item, so the content check may overrule it.
 */
export function isIngredientSectionHeader(name: string): boolean {
  const text = name.trim().replace(/\s+/g, " ");
  if (!text || text.length > 60) return false;
  if (isStrongIngredientHeading(text)) return true;
  // A row that starts with an amount is an ingredient, whatever its case.
  if (/^(?:ca\.?\s*)?[\d½¼¾⅓⅔⅛]/.test(text)) return false;
  // A list written in capitals is still a list: only a whole heading row is
  // a heading. "SALT", "OLIVE OIL" and "SOY SAUCE" are ingredients.
  return isAllCapsRow(text) && GROUP_HEADING.test(text);
}

/** True when every letter stands in capitals: "SALT", "OLIVE OIL". */
export function isAllCapsRow(name: string): boolean {
  return /^[A-ZÄÖÜß0-9 &/,'’\-]+$/.test(name) && /[A-ZÄÖÜ]{2}/.test(name);
}

/**
 * Sort ingredients by the first step that mentions them. Ingredients no step
 * mentions keep their source order behind the used ones. Positions are
 * reassigned afterwards. The sort is stable and stays inside a section: a
 * header row marks the boundary, so a sauce item never moves above its heading.
 */
export function orderByFirstStepMention(
  ingredients: readonly Ingredient[],
  steps: readonly RecipeStep[],
): Ingredient[] {
  const stepTexts = steps.map((step) => (step.text ?? "").toLowerCase());
  const ordered: Ingredient[] = [];

  const sortBlock = (block: Ingredient[]): void => {
    const decorated = block.map((ingredient, index) => ({
      ingredient,
      index,
      mention: firstMentionIndex(mentionKeys(ingredient.name), stepTexts),
    }));
    decorated.sort((a, b) => {
      const aMention = a.mention ?? Number.POSITIVE_INFINITY;
      const bMention = b.mention ?? Number.POSITIVE_INFINITY;
      if (aMention !== bMention) return aMention - bMention;
      return a.index - b.index;
    });
    ordered.push(...decorated.map((entry) => entry.ingredient));
  };

  let block: Ingredient[] = [];
  for (const ingredient of ingredients) {
    if (isIngredientSectionHeader(ingredient.name)) {
      sortBlock(block);
      block = [];
      ordered.push(ingredient);
      continue;
    }
    block.push(ingredient);
  }
  sortBlock(block);

  return ordered.map((ingredient, position) => ({ ...ingredient, position }));
}

/* ------------------------------------------------- step duration from the text */

/**
 * One duration as the source writes it, in any of the languages the importer
 * sees. The first branch reads the clock form "1:30 Std."; the second reads a
 * number, an optional range, then a unit word.
 */
const DURATION_PATTERN =
  /(?<![\d,.])(?:(\d{1,2}):([0-5]\d)\s*(?:std\.?|stunden?|h|hours?|hrs?|heures?|horas?)\b|(\d+(?:[.,]\d+)?)(?:\s*([½¼¾⅓⅔⅛]))?(?:\s*(?:[-–—]|bis|to|à|\ba\b)\s*(\d+(?:[.,]\d+)?))?\s*(sekunden?|sek\.?|seconds?|secs?|secondes?|segundos?|minuten?|minutes?|mins?|min\.?|minutos?|minuti|minuter?|minut|minuut|minuten|dakika|phút|phut|λεπτ[άό]|分|stunden?|std\.?|hours?|hrs?|hr|heures?|horas?|tim(?:e|me|mar)?\.?|timer|giờ|gio|tiếng|tieng|ώρα|時間|saat|jam|uur|godzin)(?![\p{L}\p{N}]))/giu;

/** A duration preposition in the clause before the number binds the time to its
 *  verb: "for 20 minutes", "for up to about 20 minutes". A number between the
 *  preposition and the duration means it names something else
 *  ("für 4 Portionen: 20 ..."), but an oven setting before it stays out of the way. */
const DURATION_ANCHOR = /\b(?:for|für|fur|pendant|durante|durant|por)\b/gi;
/** The clause after a lead phrase ends at punctuation, a step word or a conjunction. */
const CLAUSE_END = /[,.;!?]|\b(?:dann|danach|then|afterwards|anschließend|anschliessend|und|and)\b/i;

/**
 * A duration in front of "vor/before" is a lead time, not the step's own
 * duration: "1 Std. vor dem Braten aus dem Kühlschrank nehmen". But when a
 * durative verb follows the phrase in the same clause, the duration is the
 * action's own: "20 Minuten vor dem Backen kühlen". A later clause is a
 * different step ("... Danach 20 Minuten backen") and does not count.
 */
function isPrepReminder(tail: string, before: string): boolean {
  if (/^[\s.,;:–—-]*(?:im voraus|in advance)\b/i.test(tail)) return true;
  const match =
    /^[\s.,;:–—-]*(?:vor|before|avant|antes)\s+(?:(?:dem|der|den|the|le|la|les|el|los|las)\s+)?[\p{L}-]+\s*([\s\S]*)$/iu.exec(tail);
  if (!match) return false;
  // "for 20 minutes before serving": the preposition binds the time to the
  // verb before it, so the duration belongs to this step.
  // "approx." and "ca." end an abbreviation, not the clause.
  const clauseBefore = maskAbbreviations(before).split(CLAUSE_END).pop() ?? "";
  const anchors = [...clauseBefore.matchAll(DURATION_ANCHOR)];
  const anchor = anchors[anchors.length - 1];
  // Only a number between the preposition and the duration is another object;
  // "bake at 180 °C for 20 minutes" keeps its duration.
  if (anchor && !/\d/.test(clauseBefore.slice((anchor.index ?? 0) + anchor[0].length))) return false;
  const clause = (match[1] ?? "").split(CLAUSE_END)[0] ?? "";
  // "Kühlschrank" (fridge) contains "kühl", which is no duration verb here.
  const rest = clause.replace(/kühlschrank|kuehlschrank|refrigerator|fridge/gi, " ");
  return !PRIMARY_VERBS.test(rest);
}
/** "or up to 8 hours": an upper bound, never the step's own duration. */
const UPPER_BOUND = /(?:\bor|\boder|\bou)\s+up\s+to\s*$|(?:\bmax\.?|maximum|at most|höchstens|au plus|como máximo)\s*$/i;
/** "Vor 20 Minuten vorheizen": a lead time in front of the duration, no timer. */
const PREP_LEAD = /(?:^|[.!?;:]\s*)(?:vor|before|avant|antes)\s*$/i;

function durationFactor(word: string): number {
  const unit = word.toLowerCase().replace(/\.$/, "");
  if (/^(?:std|stunden?|h|hours?|hrs?|hr|heures?|horas?|tim(?:e|me|mar)?|timer|giờ|gio|tiếng|tieng|ώρα|時間|saat|jam|uur|godzin)$/.test(unit)) return 3600;
  if (/^(?:sek|sec|seg|second|seconde|segundo)/.test(unit)) return 1;
  return 60;
}

/** A sentence boundary keeps a nearby verb from another clause out of the score.
 *  An abbreviation dot ("35 Min.") is no boundary. */
function sentenceAround(rawText: string, start: number, end: number): string {
  const text = maskAbbreviations(rawText);
  const before = text.slice(0, start);
  const after = text.slice(end);
  const from = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf(";"));
  const stop = after.search(/[.!?;]/);
  // No punctuation after the span: the rest of the text is the sentence.
  const to = stop < 0 ? text.length - 1 : end + stop;
  return text.slice(from + 1, to + 1);
}

/** The main cooking verb of a sentence: a simmer outranks a quick sear. */
const PRIMARY_VERBS =
  /schmor|\b(?:backe|backen|backst|backt|gebacken)\b|\b(?:bake|bakes|baked|baking)\b|gr(?:ä|a)dd|garen|ziehen|ruhen|k(?:ü|u)hl|geh(?:en|t)\b|j(?:ä|a)s|proof|rise|simmer|braise|roast|cook|rest|chill|marin|ferment|steep/i;
const SECONDARY_VERBS =
  /anbrat|brat|fry|saut|r(?:ü|u)hr|r(?:ö|o)r|stir|mix|knet|kn(?:å|a)d|(?:æ|ae)lt|knead|whisk|schlag|whip|hack|chop|blend|p(?:ü|u)rier|toast|r(?:ö|o)st/i;

/** "Std." and "Min." end an abbreviation, not a sentence. Same length. */
function maskAbbreviations(text: string): string {
  return text.replace(/\b(std|min|sek|ca|mins|hrs|hr|sec|approx)\./gi, (match) => `${match.slice(0, -1)} `);
}

function verbScore(text: string, start: number, end: number): number {
  const sentence = sentenceAround(maskAbbreviations(text), start, end);
  if (PRIMARY_VERBS.test(sentence)) return 2;
  if (SECONDARY_VERBS.test(sentence)) return 1;
  return 0;
}

/** "1½ tim.": the fraction glyph adds to the whole number. */
const GLYPH_PART: Record<string, number> = {
  "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125,
};

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40,
  fortyfive: 45, sixty: 60, ninety: 90,
  eine: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7,
  acht: 8, neun: 9, zehn: 10, zwölf: 12, zwanzig: 20, dreißig: 30,
};

/**
 * Write a duration the way the pattern reads it: a word number becomes a
 * digit, "1 1/2" a decimal, "1 hr 30 mins" one length, and "10/15 min" the
 * lower bound. Runs before the scan, so the step text stays untouched.
 */
function canonicalDurations(text: string): string {
  let out = text.replace(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|sixty|ninety|eine|einer|zwei|drei|vier|f\u00fcnf|sechs|sieben|acht|neun|zehn|zw\u00f6lf|zwanzig|drei\u00dfig)\b(?=\s*(?:more\s+)?(?:min|hour|hr|sec|day|std|stunden?|minuten?|sekunden?|tagen?))/gi,
    (word) => String(WORD_NUMBERS[word.toLowerCase()] ?? word),
  );
  // "half an hour" -> 30 minutes
  out = out.replace(/\bhalf\s+an?\s+hour\b/gi, "30 minutes");
  out = out.replace(/\bhalf\s+an?\s+Stunde\b/gi, "30 Minuten");
  // mixed fraction "1 1/2" -> "1.5"
  out = out.replace(/(?<![\d,.])(\d+)\s+(\d+)\s*\/\s*(\d+)(?=\s*(?:(?:to|bis|a|à|[-–])\s*\d+(?:[.,]\d+)?\s*)?(?:min|hour|hr|sec|std|stunden?|minuten?|sekunden?))/gi,
    (whole, a: string, b: string, c: string) => {
      const den = Number(c);
      return den > 0 ? String(Number(a) + Number(b) / den) : whole;
    });
  // "1 hr 30 mins" -> 90 minutes
  out = out.replace(/(?<![\d,.])(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours|std\.?|stunden?)\s*(\d{1,3})\s*(?:min|mins|minuten?|minutes?)\b/gi,
    (whole, h: string, m: string) => {
      const hours = Number(String(h).replace(",", "."));
      const minutes = Number(m);
      return Number.isFinite(hours) && Number.isFinite(minutes)
        ? String(Math.round(hours * 60 + minutes)) + " Minuten"
        : whole;
    });
  // "10/15 minutes" -> "10 minutes"
  out = out.replace(/(?<![\d,.])(\d{1,3})\s*\/\s*(\d{1,3})(?=\s*(?:min|mins|minuten|minutos|minuti|minutes|std|stunden|hours?))/gi,
    (_whole, low: string) => `${low} `);
  return out;
}

type DurationReading = { seconds: number; score: number };

function readDurations(text: string): DurationReading[] {
  const readings: DurationReading[] = [];
  DURATION_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DURATION_PATTERN.exec(text)) !== null) {
    const end = match.index + match[0].length;
    const before = text.slice(Math.max(0, match.index - 48), match.index);
    if (isPrepReminder(text.slice(end), before)) continue;
    if (PREP_LEAD.test(text.slice(Math.max(0, match.index - 12), match.index))) continue;
    if (UPPER_BOUND.test(before)) continue;
    // "la recette de gigot de 7 heures": the title, not a step timer.
    if (/(?:recette|recipe|rezept)\b[^.!?]{0,50}$/i.test(text.slice(Math.max(0, match.index - 60), match.index))) {
      continue;
    }
    let seconds: number;
    if (match[1] !== undefined && match[2] !== undefined) {
      const hours = Number(match[1]);
      // A clock time of day ("um 14:30") is not a duration.
      if (!Number.isFinite(hours) || hours > 12) continue;
      seconds = hours * 3600 + Number(match[2]) * 60;
    } else {
      const glyph = match[4] ? GLYPH_PART[match[4]] : 0;
      const lower = Number(String(match[3]).replace(",", ".")) + (glyph ?? 0);
      if (!Number.isFinite(lower) || lower <= 0) continue;
      seconds = Math.round(lower * durationFactor(match[6] ?? ""));
    }
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 24 * 3600) continue;
    const score = verbScore(text, match.index, end);
    // "Notre gigot de 7 heures est prêt": a dish name, not a timer.
    if (score === 0 && /(?:^|[\s(])de\s*$/i.test(text.slice(Math.max(0, match.index - 12), match.index))) {
      continue;
    }
    readings.push({ seconds, score });
  }
  return readings;
}

/**
 * Read a duration the step text states ("20 Minuten kühlen", "ca. 10 Min.",
 * "1 Stunde", "1:30 Std.", "2 to 3 tablespoons ... 20 minutes"). A range takes
 * the lower bound. The unit may be German, English, French, Spanish, Italian or
 * Scandinavian.
 *
 * A step often names several durations ("5 Minuten anbraten, dann 2 Stunden
 * schmoren"). The duration of the main cooking verb wins; with no verb, the
 * first match wins. A reminder ("1 Std. vor dem Braten") never counts.
 */
export function durationFromStepText(text: string): number | null {
  if (typeof text !== "string" || !text) return null;
  const readings = readDurations(canonicalDurations(text.replace(/&nbsp;|&#160;|\u00a0/g, " ")));
  if (readings.length === 0) return null;
  let best = readings[0] as DurationReading;
  for (const reading of readings) {
    if (reading.score > best.score || (reading.score === best.score && reading.seconds > best.seconds)) {
      best = reading;
    }
  }
  return best.seconds;
}


/* ------------------------------------------------------------ baking detection */

const TEMPERATURE_PATTERN =
  /(?<![\d,.])(\d{2,3})\s*(?:°\s*([CF])?(?:\s*(cel[sz]ius|fahrenheit|celsius))?|([CF])\b|(grad|graus|grados|grader|gradi|degr[ée]s|stopni|degrees?|βαθμούς)(?![\p{L}])(?:\s*(cel[sz]ius|fahrenheit|celsius|[CF])\b)?)/giu;
/** "20 Min.", "20 minutes", "20–25 mins". `min` must be a whole word. */
const MINUTES_PATTERN =
  /(?<![\d,.])(\d{1,3})(?:\s*(?:[-–]|to|bis|a|à)\s*(\d{1,3}))?\s*(?:min(?:uten|utes?|s)?|mins?|minutter|minut|minuut|minuten|minutos?|minuti|minuta|minuty|perc|dakika|phút|phut|λεπτ[άό]|分)(?![\p{L}\p{N}])/giu;
/** "2 Stunden im Ofen": an oven time in hours becomes a bake time in minutes. */
const HOURS_PATTERN =
  /(?<![\d,.])(\d{1,2})(?:[½¼¾])?(?:\s*[-–]\s*(\d{1,2}))?\s*(?:std\.?|stunden?|hours?|hrs?|hr|heures?|horas?|giờ|tiếng|ώρα|時間|saat|jam|uur|godzin)(?![\p{L}\p{N}])/giu;
const BAKING_CONTEXT = /(?<![\p{L}\p{N}])(?:backe|backen|backst|backt|bag|bage|bagt|bake|bakes|baked|baking\b(?!\s*(?:tray|sheet|paper|parchment|rack|tin|dish|beans|mat))|gebacken|(?:back)?ofen|oven|preheat|vorheiz|ugn|ovn|ofn|four|enfourn|pr[ée]chauff|horno|horne|precalent|forno|inforna|preriscald|piekarnik|piec|piecz|piek\u0142|fornuis|voorverwarm|baka|gr[äa]dda|uuni|paist|pe[čc]|піч|печ|φούρν|ψήσ|nư[ớo]ng|lò)/iu;
/** A time is a bake time only next to the oven, never next to a pan. */
const OVEN_CONTEXT = /(?<!dutch\s)(?<![\p{L}\p{N}])(?:\bbacke|\bbacken|\bbackst|\bbackt|\bbag\b|\bbage\b|\bbagt\b|\bbake|\bbakes|\bbaked|\bbaking\b(?!\s*(?:tray|sheet|paper|parchment|rack|tin|dish|beans|mat))|gebacken|vorheiz|(?:back)?ofen\b|\boven\b|ugn|ovn|ofn|\bpreheat\b|\bbroiler\b|\bfour\b|enfourn|pr[ée]chauff|\bhorno\b|horne|precalent|\bforno\b|inforna|preriscald|piekarnik|\bpiec\b|\bpiecz\b|fornuis|voorverwarm|\bbaka\b|gr[äa]dda|\buuni\b|\bpe[čc]\b|φούρν|ψήσ|nư[ớo]ng|lò)/iu;

/**
 * A core temperature tells doneness ("bis 65 °C Kerntemperatur"), not an oven
 * setting. The mention sits in the same sentence as the oven verb, so the
 * window check alone accepts it; this word keeps it out.
 */
const CORE_TEMPERATURE =
  /kerntemperatur|kerntemp\b|innentemperatur|core\s+temperature|internal\s+temperature|temperatura\s+interna|temperatura\s+al\s+cuore|temperatur\s+im\s+kern|à\s*cœur|al\s+cuore/iu;

/** A preheat word says how long the oven warms, not how long the food bakes. */
const PREHEAT_WORD =
  /^(?:vorheiz|preheat|pr[ée]chauff|precalent|preriscald|voorverwarm|pré-aque)\p{L}*$/iu;

const HEAT_MODES: Array<[RegExp, string]> = [
  [/ober[\s\-/]*unter[\s\-]*hitze/i, "Ober-/Unterhitze"],
  [/hei(?:ß|ss)luft/i, "Heißluft"],
  [/umluft/i, "Umluft"],
  [/oberhitze/i, "Oberhitze"],
  [/unterhitze/i, "Unterhitze"],
];

/** "Umluft nicht empfehlenswert" names a mode it advises against. */
const NEGATION_BEFORE = /(?:nicht|kein|keine|keinen|no|not|without|ohne|sans|sin)\s*$/i;

function heatModeNear(text: string, start: number, end: number): string | null {
  const from = Math.max(0, start - 40);
  const to = Math.min(text.length, end + 60);
  const window = text.slice(from, to);
  for (const [pattern, label] of HEAT_MODES) {
    const match = pattern.exec(window);
    if (!match || match.index === undefined) continue;
    // A mode the text advises against is no setting for this recipe.
    if (NEGATION_BEFORE.test(window.slice(0, match.index))) continue;
    if (/^\s*(?:nicht|kein|keine|keinen|no|not|without|ohne|sans|sin)\b/i.test(window.slice(match.index + match[0].length))) {
      continue;
    }
    return label;
  }
  return null;
}

function contextNear(text: string, start: number, end: number, radius = 120): string {
  return text.slice(Math.max(0, start - radius), Math.min(text.length, end + radius));
}

/**
 * How far the nearest match of `pattern` sits from a span. A time or a
 * temperature close to the oven word is the setting; "5 Minuten in der Pfanne"
 * beside a later "20 Minuten backen" sits farther away and loses.
 */
function nearestDistance(pattern: RegExp, text: string, start: number, end: number): number {
  return nearestContext(pattern, text, start, end).distance;
}

/** The nearest match of `pattern`, with the word itself. */
function nearestContext(
  pattern: RegExp,
  text: string,
  start: number,
  end: number,
): { distance: number; word: string } {
  const scan = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let best: { distance: number; word: string; after: boolean } = {
    distance: Number.POSITIVE_INFINITY,
    word: "",
    after: false,
  };
  let match: RegExpExecArray | null;
  while ((match = scan.exec(text)) !== null) {
    const from = match.index;
    const to = match.index + match[0].length;
    const distance = to <= start ? start - to : from >= end ? from - end : 0;
    const after = from >= end;
    // A tie goes to the word after the span: "10 Minuten vorheizen" is bound
    // by "vorheizen", not by the "Ofen" in front of the number.
    if (distance < best.distance || (distance === best.distance && after && !best.after)) {
      best = { distance, word: match[0], after };
    }
    if (match[0].length === 0) scan.lastIndex += 1;
  }
  return best;
}

/** True when the closest oven word only names the preheat. */
function isPreheatSpan(text: string, start: number, end: number): boolean {
  return PREHEAT_WORD.test(nearestContext(OVEN_CONTEXT, text, start, end).word);
}

/** Round a Celsius value to the nearest multiple of 5. */
function roundCelsius(value: number): number {
  return Math.round(value / 5) * 5;
}

/**
 * Convert a Fahrenheit oven temperature to Celsius, rounded to 5 °C so the
 * result reads like a German recipe setting ("350 °F" → "175 °C").
 */
export function celsiusFromFahrenheit(fahrenheit: number): number {
  return roundCelsius(((fahrenheit - 32) * 5) / 9);
}

function isFahrenheit(scaleLetter?: string): boolean {
  return scaleLetter ? scaleLetter.toUpperCase() === "F" : false;
}

/** Celsius oven values top out near 300, so anything higher cannot be Celsius. */
const MAX_CELSIUS_OVEN = 300;

type TemperatureReading = { degrees: number; converted: boolean };

/**
 * Read one temperature mention. A named scale wins. The reviewer's reading of
 * the source comes next, so a UK pizza page that says "400 degrees" stays
 * Celsius. A bare high number is Fahrenheit only where the line speaks English
 * ("350 degrees", "400°F"). "Grad", "grader", "stopni" and the like name a
 * Celsius country: a German pizza recipe says "400 Grad" and means 400 °C.
 */
function readTemperature(
  stated: number,
  scaleLetter?: string,
  degreeWord?: string,
  scaleName?: string,
  bareScale?: "C" | "F" | null,
): TemperatureReading {
  if (scaleName) {
    return /^f/i.test(scaleName)
      ? { degrees: celsiusFromFahrenheit(stated), converted: true }
      : { degrees: stated, converted: false };
  }
  if (isFahrenheit(scaleLetter)) {
    return { degrees: celsiusFromFahrenheit(stated), converted: true };
  }
  // A stated "°C", whatever its value, is Celsius.
  if (scaleLetter) return { degrees: stated, converted: false };
  // The reviewer read the source's own scale.
  if (bareScale === "C") return { degrees: stated, converted: false };
  if (bareScale === "F") return { degrees: celsiusFromFahrenheit(stated), converted: true };
  if (stated <= MAX_CELSIUS_OVEN) return { degrees: stated, converted: false };
  const englishWord = degreeWord !== undefined && /^degrees?$/i.test(degreeWord);
  if (degreeWord !== undefined && !englishWord) return { degrees: stated, converted: false };
  return { degrees: celsiusFromFahrenheit(stated), converted: true };
}

/**
 * Rewrite each temperature that must be converted, and keep every other
 * mention as it is. Steps and descriptions pass through this, so a German
 * recipe never shows a bare Fahrenheit value.
 */
export function convertTemperaturesToCelsius(
  text: string,
  bareScale?: "C" | "F" | null,
): string {
  if (typeof text !== "string" || !text) return text;
  // The masculine ordinal "º" and the ring "˚" are written for "°".
  let normalized = text.replace(/[º˚]/g, "°");
  // A dual reading states both scales: keep the Celsius value, drop the other.
  normalized = normalized
    .replace(/(\d{2,3})\s*°\s*C\s*[/–—-]\s*\d{2,3}\s*°\s*F/gi, "$1 °C")
    .replace(/\d{2,3}\s*°\s*F\s*[/–—-]\s*(\d{2,3})\s*°\s*C/gi, "$1 °C")
    // "350 degrees F" writes the scale as a letter after the word.
    .replace(/(\d{2,3})\s*(?:degrees?|grad(?:os|er|i)?|graus|degr[ée]s|stopni|βαθμούς)\s*([CF])\b/gi, "$1°$2");
  const converted = normalized.replace(
    TEMPERATURE_PATTERN,
    (
      full: string,
      value: string,
      scaleLetter?: string,
      letterScale?: string,
      bareLetter?: string,
      degreeWord?: string,
      wordScale?: string,
    ) => {
      const stated = Number(value);
      if (!Number.isFinite(stated)) return full;
      const reading = readTemperature(
        stated,
        scaleLetter ?? bareLetter,
        degreeWord,
        letterScale ?? wordScale,
        bareScale,
      );
      // The pattern may swallow the space after "°": put one back.
      return reading.converted ? `${reading.degrees} °C${/\s$/.test(full) ? " " : ""}` : full;
    },
  );
  // A scale letter that stayed after the rewritten value ("175 °C F").
  return converted.replace(/°\s*C\s+([CF])(?!\p{L})/gu, "°C");
}

function findBakingTemperature(text: string, bareScale?: "C" | "F" | null): string | null {
  TEMPERATURE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  const candidates: Array<{ distance: number; value: string }> = [];
  while ((match = TEMPERATURE_PATTERN.exec(text)) !== null) {
    const stated = Number(match[1]);
    if (!Number.isFinite(stated)) continue;
    const degrees = readTemperature(
      stated,
      match[2] ?? match[4],
      match[5],
      match[3] ?? match[6],
      bareScale,
    ).degrees;
    // A pizza oven runs hotter than a cake: 500 °C is the top of a real range.
    if (degrees < 50 || degrees > 500) continue;
    const span = { start: match.index, end: match.index + match[0].length };
    if (!BAKING_CONTEXT.test(contextNear(text, span.start, span.end))) continue;
    if (CORE_TEMPERATURE.test(contextNear(text, span.start, span.end, 40))) continue;
    const mode = heatModeNear(text, span.start, span.end);
    const value = `${degrees} °C${mode ? ` ${mode}` : ""}`.slice(0, 80);
    const distance = nearestDistance(BAKING_CONTEXT, text, span.start, span.end);
    candidates.push({ distance, value });
  }
  if (candidates.length === 0) return null;
  // The value closest to the baking word is the oven setting; the melting
  // temperature near the same word comes second.
  candidates.sort((a, b) => a.distance - b.distance);
  return (candidates[0] as { value: string }).value;
}

type TimeReading = { value: string; preheat: boolean };

function findBakingTime(text: string): TimeReading | null {
  const candidates: Array<{ distance: number; preheat: boolean; value: string }> = [];
  HOURS_PATTERN.lastIndex = 0;
  let hour: RegExpExecArray | null;
  while ((hour = HOURS_PATTERN.exec(text)) !== null) {
    const value = Number(hour[1]);
    if (!Number.isFinite(value) || value <= 0 || value > 24) continue;
    const start = hour.index;
    const end = hour.index + hour[0].length;
    const sentence = sentenceAround(text, start, end);
    if (!OVEN_CONTEXT.test(sentence)) continue;
    const lower = value * 60;
    const upper = hour[2] ? Number(hour[2]) * 60 : null;
    const shown = upper && Number.isFinite(upper) && upper > lower ? `${lower}–${upper} Min.` : `${lower} Min.`;
    candidates.push({
      distance: nearestDistance(OVEN_CONTEXT, text, start, end),
      preheat: isPreheatSpan(text, start, end),
      value: shown.slice(0, 80),
    });
  }
  MINUTES_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MINUTES_PATTERN.exec(text)) !== null) {
    const lower = Number(match[1]);
    if (!Number.isFinite(lower) || lower <= 0 || lower > 300) continue;
    const start = match.index;
    const end = match.index + match[0].length;
    // The oven word must stand in the same sentence: "5 minutes in the pan"
    // near a later "bake" is a sear, not a bake time.
    const sentence = sentenceAround(text, start, end);
    if (!OVEN_CONTEXT.test(sentence)) continue;
    const upper = match[2] ? Number(match[2]) : null;
    const shown = upper && Number.isFinite(upper) && upper > lower ? `${lower}–${upper} Min.` : `${lower} Min.`;
    candidates.push({
      distance: nearestDistance(OVEN_CONTEXT, text, start, end),
      preheat: isPreheatSpan(text, start, end),
      value: shown.slice(0, 80),
    });
  }
  if (candidates.length === 0) return null;
  // A time next to the bake verb beats a time next to the preheat verb
  // ("10 Minuten vorheizen, dann 20 Minuten backen"). Inside one class, the
  // time closest to the oven word wins; a marinade or a sear in the same
  // sentence sits farther away and loses.
  candidates.sort((a, b) => Number(a.preheat) - Number(b.preheat) || a.distance - b.distance);
  const best = candidates[0] as { value: string; preheat: boolean };
  return { value: best.value, preheat: best.preheat };
}

/**
 * Find baking temperature and time in any of the given texts.
 *
 * Deterministic and conservative: the temperature needs a 2-3 digit number
 * right next to °C/°F/Grad *and* a baking word (backen/Backofen/vorheizen)
 * nearby, so "180 g Mehl" or a room temperature note never counts. A
 * Fahrenheit value is converted to Celsius and rounded to 5 °C. The time
 * needs minutes next to a baking word. Anything unsure stays null.
 *
 * `bareScale` is the reviewer's reading of a bare "degrees" in this source.
 */
export function detectBaking(...texts: string[]): {
  bakingTemperature: string | null;
  bakingTime: string | null;
} {
  return detectBakingWithScale(null, ...texts);
}

/** The same detector, with the source's own scale for a bare "degrees". */
export function detectBakingWithScale(
  bareScale: "C" | "F" | null | undefined,
  ...texts: string[]
): {
  bakingTemperature: string | null;
  bakingTime: string | null;
} {
  let bakingTemperature: string | null = null;
  // Steps split into actions, so the preheat stands in one text and the bake
  // in the next. A bake time in any text beats a preheat time in an earlier
  // one; the first preheat time is the fallback.
  let bakeTime: string | null = null;
  let preheatTime: string | null = null;
  for (const raw of texts) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const text = raw.replace(/\s+/g, " ");
    if (!bakingTemperature) bakingTemperature = findBakingTemperature(text, bareScale);
    if (!bakeTime) {
      const reading = findBakingTime(text);
      if (reading?.preheat) {
        if (!preheatTime) preheatTime = reading.value;
      } else if (reading) {
        bakeTime = reading.value;
      }
    }
  }
  return { bakingTemperature, bakingTime: bakeTime ?? preheatTime };
}
