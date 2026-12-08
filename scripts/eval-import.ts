/**
 * Offline regression check for the link importer.
 *
 * Every case is one page of the 50-site evaluation, saved under
 * `test/fixtures/import-eval/pages`. The run uses the production parsers and
 * `normalizeDraft`, so a change to a parser, the normalizer or a prompt shape
 * is measured against the same 50 recipes with no network and no database.
 *
 * Each case asserts what the evaluation found broken: a page still yields a
 * draft, the ingredient and step counts survive, a stated yield is not
 * re-estimated, a blocked page is still covered, durations and baking data are
 * honest, section blocks stay in order, and the weak-source warnings appear.
 *
 * Run: `bun run eval:import` (add `--json` for machine output).
 * A run fails when a case regresses or the pass count drops under the baseline
 * saved in `cases.json`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  parseRecipeJsonLd,
  parseRecipeMicrodata,
  recipeText,
} from "../apps/worker/src/fetch-source";
import { isWeakSourceText } from "../apps/worker/src/imports/link";
// Relative paths: the vitest runner does not resolve the workspace alias here.
import { parseIngredientLine } from "../packages/core/src/ingredient-line";
import {
  durationFromStepText,
  isIngredientSectionHeader,
} from "../packages/core/src/import-quality";
import { normalizeDraft, type NormalizedDraft } from "../packages/core/src/normalize";

const FIXTURES = fileURLToPath(new URL("../test/fixtures/import-eval/", import.meta.url));

type Case = {
  n: number;
  url: string;
  domain: string;
  fixture: string;
  via: string;
  structured: boolean;
  gold: {
    ingredients: number;
    steps: number;
    sourceLang: string | null;
    sectionHeaders: number;
    amountRows: number;
    hasCup: boolean;
  };
  textChars: number;
  expect: {
    servings: number | null;
    minIngredients: number | null;
    durationsContain: number[];
    bakingTemperature: string | null;
    bakingTime: string | null;
    noBaking: boolean;
    conversions: Array<{ nameIncludes: string; unit: string; amount: number }>;
    forbidBakingMode: string | null;
    warn: string[];
    forbid: string[];
    minAmountPairs?: number;
    todo: string | null;
  };
};

type Suite = { builtFrom: string; baseline: { passed: number; of: number }; cases: Case[] };

export type CaseResult = {
  n: number;
  domain: string;
  ok: boolean;
  fails: string[];
  pending: string[];
  metrics: { ingredients: number; steps: number; servings: number; warnings: string[] };
};

export type EvalResult = {
  results: CaseResult[];
  passed: number;
  total: number;
  failed: number;
  pending: number;
  baseline: { passed: number; of: number };
};

/** One block per section header; the first block holds the rows before any header. */
function sectionBlocks(rows: string[]): string[][] {
  const blocks: string[][] = [[]];
  for (const line of rows) {
    if (isIngredientSectionHeader(line)) {
      blocks.push([]);
      continue;
    }
    const block = blocks[blocks.length - 1];
    const name = canonicalName(line);
    if (block && name) block.push(name);
  }
  return blocks.filter((block) => block.length > 0);
}

/** The name a source line and a saved row share, after the amount leaves. */
function canonicalName(line: string): string {
  const parsed = parseIngredientLine(line);
  return (parsed && parsed.name ? parsed.name : "").trim().toLowerCase();
}

function sameMultiset(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const sortedLeft = [...left].sort();
  const sortedRight = [...right].sort();
  return sortedLeft.every((entry, index) => entry === sortedRight[index]);
}

/** The longest stated duration in hours, so a >8 h timer needs a source that says so. */
function statedHours(text: string): number | null {
  let max: number | null = null;
  const pattern = /(\d+(?:[.,]\d+)?)\s*(?:std\.?|stunden?|hours?|hrs?|heures?)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = Number(String(match[1]).replace(",", "."));
    if (Number.isFinite(value) && (max === null || value > max)) max = value;
  }
  return max;
}

function countAmountPairs(text: string): number {
  return (text.match(/\d+(?:[.,]\d+)?\s*(?:g|kg|ml|dl|l|tsk|msk|tbsp|tsp|cup|cups|oz|lb)\b/gi) ?? []).length;
}

function checkStructured(c: Case, parsed: NonNullable<ReturnType<typeof parseRecipeJsonLd>>): CaseResult {
  const fails: string[] = [];
  const pending: string[] = [];
  const normalized: NormalizedDraft = normalizeDraft({ ...parsed.draft, sourceLang: parsed.sourceLang });
  const recipe = normalized.recipe;
  const warnings = normalized.warnings;

  if (!recipe.title.trim()) fails.push("title is empty");
  const minIngredients = c.expect.minIngredients ?? Math.max(1, c.gold.ingredients - 2);
  if (recipe.ingredients.length < minIngredients) {
    fails.push(`ingredients ${recipe.ingredients.length} < ${minIngredients}`);
  }
  const minSteps = Math.max(1, c.gold.steps - 2);
  if (recipe.steps.length < minSteps) fails.push(`steps ${recipe.steps.length} < ${minSteps}`);

  if (c.expect.servings !== null) {
    const ok = recipe.servings === c.expect.servings && !normalized.servingsEstimated;
    if (!ok) {
      const text = `servings ${recipe.servings}${normalized.servingsEstimated ? " (estimated)" : ""}, expected ${c.expect.servings}`;
      if (c.expect.todo) pending.push(`${text} — ${c.expect.todo}`);
      else fails.push(text);
    }
  }

  const lang = (parsed.sourceLang ?? "").toLowerCase().slice(0, 2);
  if (lang && lang !== "de" && !warnings.includes("uebersetzung_fehlt")) {
    fails.push("missing uebersetzung_fehlt for a non-German source");
  }
  for (const code of c.expect.warn) {
    if (!warnings.includes(code)) fails.push(`missing warning ${code}`);
  }

  const durations = recipe.steps.flatMap((step) => (step.durationS == null ? [] : [step.durationS]));
  for (const wanted of c.expect.durationsContain) {
    if (!durations.includes(wanted)) fails.push(`duration ${wanted}s missing (${durations.join(", ") || "none"})`);
  }
  recipe.steps.forEach((step, index) => {
    if (step.durationS == null || step.durationS <= 8 * 3600) return;
    const hours = statedHours(step.text);
    if (hours === null || hours <= 8) {
      fails.push(`step ${index} timer ${step.durationS}s has no stated duration above 8 h`);
    }
  });

  if (c.expect.bakingTemperature !== null) {
    const actual = recipe.bakingTemperature ?? "";
    const ok =
      c.expect.bakingTemperature === "180"
        ? actual.startsWith("180")
        : actual === c.expect.bakingTemperature;
    if (!ok) fails.push(`bakingTemperature "${actual}", expected "${c.expect.bakingTemperature}"`);
  }
  if (c.expect.noBaking) {
    if (recipe.bakingTemperature || recipe.bakingTime) {
      fails.push(`baking data on a dish that has none: ${recipe.bakingTemperature ?? "-"} / ${recipe.bakingTime ?? "-"}`);
    }
  }
  if (c.expect.bakingTime !== null && recipe.bakingTime !== c.expect.bakingTime) {
    fails.push(`bakingTime "${recipe.bakingTime ?? "-"}", expected "${c.expect.bakingTime}"`);
  }
  if (c.expect.forbidBakingMode && (recipe.bakingTemperature ?? "").includes(c.expect.forbidBakingMode)) {
    fails.push(`bakingTemperature names ${c.expect.forbidBakingMode}`);
  }

  if (c.gold.sectionHeaders > 0) {
    const source = sectionBlocks(parsed.draft.ingredients as string[]);
    const output = recipe.ingredients.map((item) => item.name.trim().toLowerCase());
    let cursor = 0;
    for (const block of source) {
      let found = -1;
      for (let start = cursor; start + block.length <= output.length; start += 1) {
        if (sameMultiset(output.slice(start, start + block.length), block)) {
          found = start;
          break;
        }
      }
      if (found < 0) {
        fails.push(`section not in order: ${block.slice(0, 2).join(", ")}`);
        break;
      }
      cursor = found + block.length;
    }
  }

  // P0-5: no heading survives as an ingredient.
  if (recipe.ingredients.some((item) => isIngredientSectionHeader(item.name))) {
    fails.push("a section heading is saved as an ingredient");
  }
  // P0-5: no entity, tag or leftover markup in any text.
  const saved = JSON.stringify({
    title: recipe.title,
    description: recipe.description,
    names: recipe.ingredients.map((item) => item.name),
    steps: recipe.steps.map((step) => step.text),
  });
  if (/&nbsp;|&#\d+;|&#x[0-9a-f]+;|<[a-z][^>]*>/i.test(saved)) {
    fails.push("HTML entity or tag left in the draft");
  }
  // P0-2: a stated amount reaches the row, and no mass or volume is a Stück.
  const withAmount = recipe.ingredients.filter((item) => item.amount !== null).length;
  if (c.gold.amountRows >= 3) {
    const need = Math.ceil(c.gold.amountRows * 0.95);
    if (withAmount < need) {
      fails.push(`${withAmount} rows with amount, expected ${need} of ${c.gold.amountRows} stated lines`);
    }
  }
  const measureWord = /^(?:g|kg|mg|ml|cl|dl|l|oz|lb|grams?|gramm|gramos|gramów|gramas|ounces?|pounds?|cups?|tbsp|tsp)\b/i;
  if (recipe.ingredients.some((item) => item.unit === "stueck" && measureWord.test(item.name))) {
    fails.push("a mass or volume measure is saved as Stück");
  }
  if (c.gold.hasCup && recipe.ingredients.some((item) => item.unit === "tasse")) {
    fails.push("a US cup is saved as Tasse");
  }
  for (const conversion of c.expect.conversions) {
    const row = recipe.ingredients.find((item) =>
      item.name.toLowerCase().includes(conversion.nameIncludes.toLowerCase()),
    );
    if (!row || row.unit !== conversion.unit || row.amount === null || Math.abs(row.amount - conversion.amount) > 0.5) {
      fails.push(
        `${conversion.nameIncludes}: ${row ? `${row.amount} ${row.unit} ${row.name}` : "row missing"}, expected ${conversion.amount} ${conversion.unit}`,
      );
    }
  }

  return {
    n: c.n,
    domain: c.domain,
    ok: fails.length === 0,
    fails,
    pending,
    metrics: {
      ingredients: recipe.ingredients.length,
      steps: recipe.steps.length,
      servings: recipe.servings,
      warnings,
    },
  };
}

function checkText(c: Case, html: string): CaseResult {
  const fails: string[] = [];
  const text = recipeText(html, c.url);
  if (text.length < 40) fails.push("no readable text");
  for (const pattern of c.expect.forbid) {
    if (text.toLowerCase().includes(pattern.toLowerCase())) fails.push(`text carries "${pattern}"`);
  }
  if (isWeakSourceText(text) !== text.length < 1_500) fails.push("weak-source rule mismatch");
  const minPairs = c.expect.minAmountPairs ?? 0;
  if (minPairs > 0 && countAmountPairs(text) < minPairs) {
    fails.push(`fallback text has ${countAmountPairs(text)} amount pairs, expected ${minPairs}`);
  }
  return {
    n: c.n,
    domain: c.domain,
    ok: fails.length === 0,
    fails,
    pending: [],
    metrics: { ingredients: 0, steps: 0, servings: 0, warnings: [] },
  };
}

export function checkCase(c: Case, html: string): CaseResult {
  const parsed = parseRecipeJsonLd(html, c.url) ?? parseRecipeMicrodata(html, c.url);
  if (Boolean(parsed) !== c.structured) {
    return {
      n: c.n,
      domain: c.domain,
      ok: false,
      fails: [`structured=${Boolean(parsed)}, expected ${c.structured}`],
      pending: [],
      metrics: { ingredients: 0, steps: 0, servings: 0, warnings: [] },
    };
  }
  return parsed ? checkStructured(c, parsed) : checkText(c, html);
}

export function runEval(): EvalResult {
  const suite = JSON.parse(readFileSync(`${FIXTURES}cases.json`, "utf8")) as Suite;
  const results: CaseResult[] = [];
  for (const c of suite.cases) {
    let html: string;
    try {
      html = gunzipSync(readFileSync(`${FIXTURES}${c.fixture}`)).toString("utf8");
    } catch {
      results.push({
        n: c.n,
        domain: c.domain,
        ok: false,
        fails: [`fixture ${c.fixture} missing`],
        pending: [],
        metrics: { ingredients: 0, steps: 0, servings: 0, warnings: [] },
      });
      continue;
    }
    results.push(checkCase(c, html));
  }
  const passed = results.filter((result) => result.ok).length;
  return {
    results,
    passed,
    total: results.length,
    failed: results.length - passed,
    pending: results.reduce((sum, result) => sum + result.pending.length, 0),
    baseline: suite.baseline,
  };
}

export function updateBaseline(result: EvalResult): void {
  const path = `${FIXTURES}cases.json`;
  const suite = JSON.parse(readFileSync(path, "utf8")) as Suite;
  suite.baseline = { passed: result.passed, of: result.total };
  writeFileSync(path, `${JSON.stringify(suite, null, 2)}\n`);
}

function main(argv: string[]): void {
  const result = runEval();
  if (argv.includes("--update-baseline")) updateBaseline(result);

  if (argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const caseResult of result.results) {
      if (caseResult.ok && caseResult.pending.length === 0) continue;
      const head = `${String(caseResult.n).padStart(2, "0")} ${caseResult.domain}`;
      for (const fail of caseResult.fails) console.log(`FAIL ${head}: ${fail}`);
      for (const note of caseResult.pending) console.log(`TODO ${head}: ${note}`);
    }
    console.log(
      `\n${result.passed}/${result.total} cases pass, ${result.failed} fail, ${result.pending} open P0 items. Baseline: ${result.baseline.passed}/${result.baseline.of}.`,
    );
  }

  if (result.failed > 0) process.exitCode = 1;
  if (result.baseline.passed > 0 && result.passed < result.baseline.passed) {
    console.error(`Regression: ${result.passed} < baseline ${result.baseline.passed}`);
    process.exitCode = 1;
  }
}

// The vitest suite imports `runEval`; only a direct run prints and sets a code.
const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("/scripts/eval-import.ts");
if (invokedDirectly) main(process.argv.slice(2));
