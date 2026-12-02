import { describe, expect, it } from "vitest";
import {
  buildChain,
  chainRating,
  canRate,
  isValidStars,
  averageRating,
} from "../src/ratings";
import {
  formatAmount,
  formatIngredient,
  mergeAmount,
  presentAmount,
  scaleAmount,
} from "../src/units";
import { buildShoppingList } from "../src/shopping";
import { accessFor } from "../src/visibility";
import { diffLines } from "../src/diff";
import {
  compileFilter,
  escapeLike,
  FilterValidationError,
  ingredientKey,
  ingredientPattern,
  personLabels,
  personTokens,
  pruneUnknown,
  relaxVariants,
  validateFilter,
} from "../src/filter";
import { cleanTagEntries, normalizeDraft, normalizeUnit, parseAmount, tagPlan } from "../src/normalize";
import { TAG_GENERA, tagGenus, tagRulesText } from "../src/tags";
import {
  celsiusFromFahrenheit,
  convertTemperaturesToCelsius,
  detectBaking,
  durationFromStepText,
  estimateServings,
  orderByFirstStepMention,
} from "../src/import-quality";

describe("units", () => {
  it("scales 3 eggs by 1.5 to 4 1/2, never a third", () => {
    const scaled = scaleAmount(3, "stueck", 1.5);
    expect(scaled).toBe(4.5);
    expect(formatAmount(scaled)).toBe("4 ½");
  });

  it("keeps count steps of one half", () => {
    expect(scaleAmount(1, "stueck", 1 / 3)).toBe(0.5);
    expect(scaleAmount(3, "stueck", 1 / 3)).toBe(1);
  });

  it("rounds grams to 5 and ml to 10", () => {
    expect(scaleAmount(100, "g", 1 / 3)).toBe(35);
    expect(scaleAmount(100, "ml", 1 / 3)).toBe(30);
    expect(scaleAmount(2, "tl", 1 / 3)).toBe(0.75);
    expect(scaleAmount(1, "el", 1 / 3)).toBe(0.5);
  });

  it("keeps floats out of the result", () => {
    const value = scaleAmount(200, "g", 1.5);
    expect(value).toBe(300);
    expect(String(value)).not.toContain("000000");
  });

  it("promotes large amounts for display", () => {
    expect(presentAmount(1500, "g")).toEqual({ amount: 1.5, unit: "kg" });
    expect(presentAmount(2000, "ml")).toEqual({ amount: 2, unit: "l" });
    expect(presentAmount(500, "g")).toEqual({ amount: 500, unit: "g" });
  });

  it("formats German amounts", () => {
    expect(formatAmount(1)).toBe("1");
    expect(formatAmount(0.5)).toBe("½");
    expect(formatAmount(1.5)).toBe("1 ½");
    expect(formatAmount(0.25)).toBe("¼");
    expect(formatAmount(200)).toBe("200");
    expect(formatIngredient(1.5, "kg", "Kartoffeln")).toBe("1 ½ kg Kartoffeln");
    expect(formatIngredient(1, "zehe", "Knoblauch")).toBe("1 Zehe Knoblauch");
  });

  it("merges equal units and keeps teaspoon and tablespoon apart", () => {
    expect(mergeAmount({ amount: 100, unit: "g" }, { amount: 50, unit: "g" })).toEqual({
      amount: 150,
      unit: "g",
    });
    expect(mergeAmount({ amount: 1, unit: "tl" }, { amount: 1, unit: "el" })).toEqual({
      amount: 1,
      unit: "tl",
    });
  });
});

describe("ratings", () => {
  it("accepts half stars only", () => {
    expect(isValidStars(3.5)).toBe(true);
    expect(isValidStars(0)).toBe(false);
    expect(isValidStars(5.5)).toBe(false);
    expect(isValidStars(3.2)).toBe(false);
    expect(isValidStars(0.5)).toBe(true);
  });

  it("needs a cook event", () => {
    expect(canRate(0)).toBe(false);
    expect(canRate(1)).toBe(true);
  });

  it("takes the own rating first, then the chain, never a foreign rating", () => {
    const chain = buildChain(
      { id: "v3", parentId: "v2" },
      {
        v2: { id: "v2", parentId: "v1" },
        v1: { id: "v1", parentId: null },
        foreign: { id: "foreign", parentId: null },
      },
    );
    expect(chain.map((n) => n.depth)).toEqual([0, 1, 2]);
    const own = chainRating(chain, { v3: 5, v2: 3 });
    expect(own?.stars).toBe(5);
    const inherited = chainRating(chain, { v2: 3 });
    expect(inherited).toMatchObject({ stars: 3, recipeId: "v2", depth: 1 });
    expect(chainRating(chain, { foreign: 5 })).toBeNull();
  });

  it("averages to one decimal and ignores invalid values", () => {
    expect(averageRating([4, 5, 4.5])).toBe(4.5);
    expect(averageRating([])).toBeNull();
    expect(averageRating([3, 9])).toBe(3);
  });
});

describe("visibility", () => {
  const base = { ownerId: "owner", visibility: "friends" as const };
  const member = { userId: "m", isFriend: false, hasPrivateLink: false, isMember: true };
  const friend = { ...member, userId: "f", isFriend: true };
  const owner = { ...member, userId: "owner" };
  const link = { ...member, userId: "l", hasPrivateLink: true };

  it("keeps a private recipe to its owner, even by link", () => {
    const recipe = { ...base, visibility: "private" as const };
    expect(accessFor(owner, recipe).view).toBe(true);
    expect(accessFor(friend, recipe).view).toBe(false);
    expect(accessFor(link, recipe).view).toBe(false);
  });

  it("lets a friend read and comment", () => {
    const access = accessFor(friend, base);
    expect(access.view).toBe(true);
    expect(access.comment).toBe(true);
    expect(access.edit).toBe(false);
  });

  it("lets a member read but not comment", () => {
    const access = accessFor(member, { ...base, visibility: "members" });
    expect(access.view).toBe(true);
    expect(access.comment).toBe(false);
  });

  it("lets a link holder read and comment a non-private recipe", () => {
    const access = accessFor(link, base);
    expect(access.view).toBe(true);
    expect(access.comment).toBe(true);
    expect(access.edit).toBe(false);
  });

  it("blocks archived edits and deleted reads", () => {
    expect(accessFor(owner, { ...base, archivedAt: "2024-01-01" }).edit).toBe(false);
    expect(accessFor(member, { ...base, deletedAt: "2024-01-01" }).view).toBe(false);
  });

  it("gives no one write through a private link", () => {
    expect(accessFor(link, base).share).toBe(false);
    expect(accessFor(link, base).edit).toBe(false);
  });
});

describe("diff", () => {
  it("reports changed, added, removed and moved", () => {
    const a = [
      { lineageKey: "k1", amount: 100, unit: "g", name: "Mehl", note: null },
      { lineageKey: "k2", amount: 2, unit: "stueck", name: "Eier", note: null },
    ];
    const b = [
      { lineageKey: "k2", amount: 3, unit: "stueck", name: "Eier", note: null },
      { lineageKey: "k1", amount: 100, unit: "g", name: "Mehl", note: null },
      { lineageKey: "k3", amount: 1, unit: "tl", name: "Salz", note: null },
    ];
    const diff = diffLines(a, b, { fields: ["amount", "unit", "name", "note"] });
    expect(diff.find((d) => d.lineageKey === "k2")?.kind).toBe("changed");
    expect(diff.find((d) => d.lineageKey === "k3")?.kind).toBe("added");
    expect(diff.find((d) => d.lineageKey === "k1")?.kind).toBe("moved");

    const removed = diffLines(b, a, { fields: ["amount"] });
    expect(removed.find((d) => d.lineageKey === "k3")?.kind).toBe("removed");
  });
});

describe("filter", () => {
  const base = {
    tagsAll: [], tagsAny: [], tagsNone: [], ratings: [], cookedBy: [],
    neverCookedBy: [], cookedBeforeDays: null, authors: [], ingredients: [],
    ingredientsExclude: [], text: [], maxMinutes: null, similarTo: null, logic: null,
    owner: "all" as const, sort: "newest" as const,
  };
  const ctx = {
    viewerId: "me-id",
    friendIds: ["friend-id"],
    persons: { me: "me-id", Anna: "friend-id" },
    knownTags: ["vegetarisch"],
  };

  it("compiles tags, persons and sort to parameters", () => {
    const { sql, params } = compileFilter(
      {
        ...base,
        tagsAll: ["vegetarisch"],
        ratings: [{ person: "Anna", min: 4 }],
        cookedBy: ["me"],
        owner: "friends",
        sort: "newest",
      },
      ctx,
    );
    expect(sql).toContain("rating_chain");
    expect(sql).toContain("order by r.created_at desc");
    expect(sql).not.toContain("vegetarisch");
    expect(params).toContain("friend-id");
  });

  it("rejects an unknown person or tag", () => {
    expect(() => compileFilter({ ...base, ratings: [{ person: "Fremd", min: 4 }] }, ctx)).toThrow(
      FilterValidationError,
    );
    expect(() => compileFilter({ ...base, tagsAll: ["gibt-es-nicht"] }, ctx)).toThrow();
  });

  it("never returns a private recipe of another person", () => {
    const { sql } = compileFilter(
      { ...base, sort: "title" },
      ctx,
    );
    // Own recipes, members-only recipes, and a friend's non-private recipe.
    // A stranger's friends-only recipe stays out.
    expect(sql).toContain("r.owner_id = $1");
    expect(sql).toContain("r.visibility = 'members'");
    expect(sql).toContain("(r.visibility = 'friends' and r.owner_id = any($2::uuid[]))");
  });

  it("reads a recipe from a person as their own recipe, not one they cooked", () => {
    const { sql, params } = compileFilter(
      { ...base, authors: ["Anna"] },
      ctx,
    );
    expect(sql).toContain("r.owner_id = any(");
    expect(sql).not.toContain("cook_events");
    expect(params.flat()).toContain("friend-id");
  });

  it("looks for a food in the ingredient lines, not in the tags", () => {
    const { sql, params } = compileFilter(
      { ...base, ingredients: ["Pfirsich"] },
      ctx,
    );
    expect(sql).toContain("from recipe_ingredients");
    expect(sql).not.toContain("recipe_tags");
    expect(sql).not.toContain("Pfirsich");
    expect(params.some((value) => typeof value === "string" && value.includes("pfirsich"))).toBe(true);
  });

  it("keeps a short food exact and folds a long one to one key", () => {
    expect(ingredientPattern("Ei")).toContain("(^|[^a-z0-9])ei($|[^a-z0-9])");
    expect(ingredientPattern("Eis")).toContain("(^|[^a-z0-9])eis($|[^a-z0-9])");
    // "Nüsse" and "Nuss" meet on one key, "Zwiebeln" and "Zwiebel" too.
    expect(ingredientKey("Nüsse")).toBe("nuss");
    expect(ingredientKey("Nuss")).toBe("nuss");
    expect(ingredientKey("Zwiebeln")).toBe("zwiebel");
    expect(ingredientKey("Pfirsiche")).toBe("pfirsich");
    expect(ingredientKey("Reis")).toBe("reis");
  });

  it("lets a long food sit inside a compound name", () => {
    const { sql, params } = compileFilter({ ...base, ingredients: ["Zwiebel"] }, ctx);
    expect(sql).toContain("ingredient_key(ri.name) like");
    expect(params.some((value) => typeof value === "string" && value.includes("zwiebel"))).toBe(true);
  });

  it("reads a food avoidance as a not-exists", () => {
    const { sql, params } = compileFilter({ ...base, ingredientsExclude: ["Nüsse"] }, ctx);
    expect(sql).toContain("not exists (select 1 from recipe_ingredients");
    expect(sql).toContain("ingredient_key(ri.name) like");
    // A compound counts: "ohne Nüsse" must also drop Haselnüsse and Nussbutter.
    expect(params.some((value) => typeof value === "string" && value.includes("%nuss%"))).toBe(true);
  });

  it("keeps an excluded tag out of the result", () => {
    const { sql } = compileFilter({ ...base, tagsNone: ["vegetarisch"] }, ctx);
    expect(sql).toContain("not exists (select 1 from recipe_tags");
    expect(() => compileFilter({ ...base, tagsNone: ["gibt-es-nicht"] }, ctx)).toThrow(FilterValidationError);
  });

  it("looks in the title and description, never in the body text", () => {
    const { sql } = compileFilter({ ...base, text: ["Ofen"] }, ctx);
    expect(sql).toContain("r.title ilike");
    expect(sql).toContain("r.description");
    expect(sql).not.toContain("raw_text");
  });

  it("filters by measured minutes and by the last cook", () => {
    const { sql, params } = compileFilter({ ...base, maxMinutes: 30, cookedBeforeDays: 10 }, ctx);
    expect(sql).toContain("sum(rs.duration_s)");
    expect(params).toContain(1800);
    expect(sql).toContain("max(ce.cooked_at)");
    expect(params).toContain(10);
  });

  it("reads never cooked as no cook event", () => {
    const { sql } = compileFilter({ ...base, neverCookedBy: ["me"] }, ctx);
    expect(sql).toContain("not exists (select 1 from cook_events");
  });

  it("joins the ways of one word with or", () => {
    const { sql } = compileFilter(
      {
        ...base,
        tagsAll: ["vegetarisch"],
        logic: { or: [{ text: "Pfirsich" }, { ingredient: "Pfirsich" }, { tag: "pfirsiche" }] },
      },
      { ...ctx, knownTags: ["vegetarisch", "pfirsiche"] },
    );
    const block = sql.slice(sql.indexOf("(r.title ilike"));
    expect(block).toContain(" or ");
    expect(block).toContain("recipe_ingredients");
    expect(sql).toContain("lower(t.slug) = lower(");
  });

  it("nests and, or and not as deep as the wish needs", () => {
    const { sql } = compileFilter(
      {
        ...base,
        logic: {
          and: [
            { tag: "vegetarisch" },
            { not: { ingredient: "Nuss" } },
            { or: [{ text: "Ofen" }, { ingredient: "Kürbis" }] },
          ],
        },
      },
      ctx,
    );
    expect(sql).toContain("lower(t.slug) = lower(");
    expect(sql).toContain("not exists (select 1 from recipe_ingredients");
    expect(sql).toMatch(/\(r\.title ilike .* or exists \(select 1 from recipe_ingredients/);
  });

  it("refuses a tree that is too deep or names an unknown tag", () => {
    let deep: NonNullable<FilterDsl["logic"]> = { text: "tief" };
    for (let index = 0; index < 8; index += 1) deep = { and: [deep] };
    expect(() => compileFilter({ ...base, logic: deep }, ctx)).toThrow(FilterValidationError);
    expect(() => compileFilter({ ...base, logic: { tag: "gibt-es-nicht" } }, ctx)).toThrow(
      FilterValidationError,
    );
  });

  it("needs a resolved recipe for a similar wish and ranks by the shared parts", () => {
    expect(() => compileFilter({ ...base, similarTo: "Omas Kuchen" }, ctx)).toThrow(FilterValidationError);
    const { sql, scoreSql } = compileFilter(
      { ...base, similarTo: "Omas Kuchen" },
      { ...ctx, similarToId: "target-id" },
    );
    expect(sql).toContain("r.id <> ");
    expect(sql).toContain("recipe_ingredients");
    expect(sql).toContain("order by least(1.0, (3 * (select coalesce(sum(rt.weight * rt2.weight)");
    expect(scoreSql).toContain("count(distinct ingredient_key(ri.name))");
  });

  it("refuses an empty leaf instead of matching silently", () => {
    expect(() => compileFilter({ ...base, logic: { and: [{} as never] } }, ctx)).toThrow(FilterValidationError);
  });

  it("reports what the model must repair", () => {
    const problems = validateFilter(
      {
        ...base,
        tagsAll: ["gibt-es-nicht"],
        authors: ["Fremd"],
        logic: { or: [{ tag: "auch-nicht" }, { text: "Ofen" }] },
      },
      ctx,
    );
    const codes = problems.map((problem) => problem.code);
    expect(codes).toContain("unknown_tag");
    expect(codes).toContain("unknown_person");
    expect(problems.length).toBeGreaterThanOrEqual(3);
  });

  it("prunes an unknown leaf and keeps the good part of the wish", () => {
    const pruned = pruneUnknown(
      {
        ...base,
        tagsAll: ["gibt-es-nicht", "vegetarisch"],
        logic: { and: [{ tag: "auch-nicht" }, { text: "Ofen" }] },
      },
      ctx,
    );
    expect(pruned.tagsAll).toEqual(["vegetarisch"]);
    expect(JSON.stringify(pruned.logic)).toBe(JSON.stringify({ text: "Ofen" }));
    expect(pruned.logic).not.toBeNull();
  });

  it("keeps a not around nothing out of the query", () => {
    const pruned = pruneUnknown({ ...base, logic: { not: { tag: "auch-nicht" } } }, ctx);
    expect(pruned.logic).toBeNull();
  });

  it("does not let one repeated ingredient reach a full score", () => {
    const { scoreSql } = compileFilter(
      { ...base, similarTo: "Omas Kuchen" },
      { ...ctx, similarToId: "target-id" },
    );
    // The numerator counts each shared ingredient once and the denominator is
    // the named recipe's own weight, both in SQL.
    expect(scoreSql).toContain("count(distinct ingredient_key(ri.name))");
    expect(scoreSql).toContain("greatest(1, (3 * (select coalesce(sum(rt2.weight)");
    expect(scoreSql).toContain("least(1.0,");
  });

  it("orders by the viewer's rating chain and ends every sort on the id", () => {
    const { orderBy } = compileFilter({ ...base, sort: "rating_desc" }, ctx);
    expect(orderBy).toContain("rating_chain(r.id, $1)");
    expect(orderBy.endsWith("r.id desc")).toBe(true);
    expect(compileFilter({ ...base, sort: "newest" }, ctx).orderBy).toBe("r.created_at desc, r.id desc");
    expect(compileFilter({ ...base, sort: "title" }, ctx).orderBy).toBe("r.title asc, r.id asc");
  });

  it("treats a wildcard in a word as a letter", () => {
    expect(escapeLike("50%")).toBe("50\\%");
    const { params } = compileFilter({ ...base, text: ["50%"] }, ctx);
    expect(params).toContain("%50\\%%");
  });

  it("maps German person tokens", () => {
    expect(personTokens({ id: "a", name: "Ich" }, [{ id: "b", name: "Anna" }]).Anna).toBe("b");
  });

  it("keeps two friends with one name apart", () => {
    const tokens = personTokens(
      { id: "a", name: "Ich" },
      [{ id: "b", name: "Anna" }, { id: "c", name: "Anna" }],
    );
    expect(tokens["Anna"]).toBeUndefined();
    expect(tokens["Anna (1)"]).toBe("b");
    expect(tokens["Anna (2)"]).toBe("c");
    // The model sees one label per person, never the lowercase twin.
    expect(personLabels(tokens).sort()).toEqual(["Anna (1)", "Anna (2)", "me"]);
  });

  it("gives the viewer their own name, not the friend who shares it", () => {
    const tokens = personTokens({ id: "a", name: "Anna" }, [{ id: "b", name: "Anna" }]);
    expect(tokens["Anna"]).toBe("a");
    expect(tokens["Anna (1)"]).toBe("b");
  });

  it("reports the values it had to drop", () => {
    const dropped: string[] = [];
    pruneUnknown(
      { ...base, tagsAll: ["gibt-es-nicht"], authors: ["Fremd"] },
      ctx,
      dropped,
    );
    expect(dropped).toContain("Tag „gibt-es-nicht“");
    expect(dropped).toContain("Person „Fremd“");
  });

  it("offers one widening per condition", () => {
    const variants = relaxVariants({
      ...base,
      tagsAll: ["vegetarisch"],
      ingredients: ["Pfirsich"],
      maxMinutes: 30,
    });
    const ids = variants.map((variant) => variant.id);
    expect(ids).toContain("minutes");
    expect(ids).toContain("tag:vegetarisch");
    expect(ids).toContain("ingredient:Pfirsich");
    expect(relaxVariants(base)).toHaveLength(0);
  });
});

describe("shopping list", () => {
  it("merges equal units and keeps teaspoon and tablespoon separate", () => {
    const { items } = buildShoppingList([
      {
        recipeId: "1",
        recipeTitle: "A",
        servings: 4,
        baseServings: 4,
        ingredients: [
          { amount: 200, unit: "g", name: "Mehl" },
          { amount: 1, unit: "tl", name: "Salz" },
        ],
      },
      {
        recipeId: "2",
        recipeTitle: "B",
        servings: 2,
        baseServings: 4,
        ingredients: [
          { amount: 300, unit: "g", name: "mehl" },
          { amount: 2, unit: "el", name: "Salz" },
        ],
      },
    ]);
    const flour = items.find((i) => i.name === "mehl" || i.name === "Mehl");
    expect(flour?.amount).toBe(350);
    expect(items.filter((i) => i.name === "Salz")).toHaveLength(2);
  });

  it("uses the chosen servings", () => {
    const { items } = buildShoppingList([
      {
        recipeId: "1",
        recipeTitle: "A",
        servings: 8,
        baseServings: 4,
        ingredients: [{ amount: 2, unit: "stueck", name: "Eier" }],
      },
    ]);
    expect(items[0]?.amount).toBe(4);
  });
});

describe("normalize", () => {
  it("parses German amounts and units", () => {
    expect(parseAmount("1,5")).toBe(1.5);
    expect(parseAmount("1 1/2")).toBe(1.5);
    expect(parseAmount("½")).toBe(0.5);
    expect(parseAmount("ca. 200")).toBe(200);
    expect(parseAmount("viel")).toBeNull();
    expect(normalizeUnit("Teelöffel")).toBe("tl");
    expect(normalizeUnit("grams")).toBe("g");
  });

  it("builds a valid draft and asks for a screenshot when empty", () => {
    const result = normalizeDraft({
      title: "  Test  ",
      servings: "2",
      ingredients: [{ amount: "1/2", unit: "TL", name: " Salz " }],
      steps: ["Mischen."],
    });
    expect(result.recipe.title).toBe("Test");
    expect(result.recipe.ingredients[0]).toMatchObject({ amount: 0.5, unit: "tl", name: "Salz" });
    expect(result.recipe.steps[0]?.position).toBe(0);
    expect(result.asksForScreenshot).toBe(false);

    const empty = normalizeDraft({ title: "Nichts" });
    expect(empty.asksForScreenshot).toBe(true);
    expect(empty.warnings).toContain("kein_rezept_gefunden");
  });

  it("keeps positions contiguous and drops empty rows", () => {
    const result = normalizeDraft({
      title: "X",
      ingredients: ["Mehl", "", "  ", "Salz"],
      steps: [{ text: "A" }, { text: "" }, { text: "B" }],
    });
    expect(result.recipe.ingredients.map((i) => i.position)).toEqual([0, 1]);
    expect(result.recipe.steps.map((s) => s.position)).toEqual([0, 1]);
  });

  it("drops a tag that only repeats an ingredient", () => {
    const result = normalizeDraft({
      title: "Ofengemüse",
      ingredients: ["2 Tomaten", "1 Zwiebel", "200 g Kürbis"],
      steps: ["Alles backen."],
      tags: [
        { name: "tomatEN", genus: "gerichtform" },
        { name: "zwiebel", genus: "gerichtform" },
        { name: "kürbis", genus: "gerichtform" },
        { name: "hauptgericht", genus: "speisenart" },
        { name: "ofengemüse", genus: "garmethode" },
      ],
    });
    expect(result.recipe.tagNames).toEqual(["hauptgericht", "ofengemüse"]);
  });

  it("drops a tag without a genus, because no theme can hold it", () => {
    const plan = tagPlan(
      [
        { name: "beilage", genus: "speisenart", confidence: 0.9 },
        { name: "schnell", confidence: 0.9 },
        { name: "hausmannskost", genus: "erfunden", confidence: 0.9 },
        "herbst",
      ],
      [],
    );
    expect(plan.kept.map((tag) => tag.name)).toEqual(["beilage"]);
    expect(plan.suggestions).toEqual([]);
  });

  it("keeps the genus a tag names and orders by fit", () => {
    const entries = cleanTagEntries(
      [
        { name: "Beilage", genus: "speisenart", confidence: 0.7 },
        { name: "Ofengemüse", genus: "garmethode", confidence: 0.9 },
        { name: "Tomaten", genus: "garmethode", confidence: 0.9 },
      ],
      ["2 Tomaten"],
    );
    expect(entries).toEqual([
      { name: "ofengemüse", genus: "garmethode", confidence: 0.9 },
      { name: "beilage", genus: "speisenart", confidence: 0.7 },
    ]);
  });

  it("offers a weak tag instead of applying it", () => {
    const plan = tagPlan(
      [
        { name: "beilage", genus: "speisenart", confidence: 0.9 },
        { name: "schnell", genus: "aufwand", confidence: 0.4 },
        { name: "Tomaten", genus: "garmethode", confidence: 0.4 },
      ],
      ["Tomaten"],
    );
    expect(plan.kept.map((tag) => tag.name)).toEqual(["beilage"]);
    expect(plan.suggestions.map((tag) => tag.name)).toEqual(["schnell"]);
  });

  it("keeps one answer per question, and two only for kitchen and occasion", () => {
    const result = normalizeDraft({
      title: "Strangolapreti",
      ingredients: ["500 g Brot", "500 g Spinat"],
      steps: ["Kochen."],
      tags: [
        { name: "knödel", genus: "gerichtform", confidence: 0.9 },
        { name: "nockerl", genus: "gerichtform", confidence: 0.8 },
        { name: "italienisch", genus: "kueche", confidence: 0.9 },
        { name: "trentino-südtirol", genus: "kueche", confidence: 0.85 },
        { name: "norditalienisch", genus: "kueche", confidence: 0.7 },
        { name: "kochen", genus: "garmethode", confidence: 0.9 },
      ],
    });
    expect(result.recipe.tagNames).toEqual([
      "knödel",
      "italienisch",
      "kochen",
      "trentino-südtirol",
    ]);
  });

  it("keeps tags unique, lowercase and free of empty rows", () => {
    const result = normalizeDraft({
      title: "X",
      ingredients: ["Mehl"],
      steps: ["Backen."],
      tags: [
        { name: " Herbst ", genus: "saison" },
        { name: "herbst", genus: "saison" },
        { name: "beilage", genus: "speisenart" },
        "",
        7,
      ],
    });
    expect(result.recipe.tagNames).toEqual(["herbst", "beilage"]);
  });
});

describe("tag genera", () => {
  it("knows every genus by id and by label", () => {
    expect(tagGenus("Anlass")).toBe("anlass");
    expect(tagGenus("  garmethode ")).toBe("garmethode");
    expect(tagGenus("zutat")).toBeNull();
    expect(TAG_GENERA.length).toBeGreaterThan(9);
  });

  it("reads the spelling a model writes instead of the label", () => {
    // The label is "Gerichtsform". A model that writes the genus by sense,
    // with an umlaut, in capitals or with a space still lands on it.
    expect(tagGenus("Gerichtsform")).toBe("gerichtform");
    expect(tagGenus("Gerichtform")).toBe("gerichtform");
    expect(tagGenus(" Gerichts-Form ")).toBe("gerichtform");
    expect(tagGenus("GERÄT")).toBe("geraetebedarf");
    expect(tagGenus("Kueche")).toBe("kueche");
    expect(tagGenus("Ernährung")).toBe("ernaehrungsform");
    expect(tagGenus("Jahreszeit")).toBe("saison");
  });

  it("keeps one genus per question", () => {
    const labels = TAG_GENERA.map((genus) => genus.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    // Schwierigkeit duplicated Aufwand and is gone.
    expect(tagGenus("schwierigkeit")).toBeNull();
  });

  it("writes the rules without an example value", () => {
    const rules = tagRulesText();
    for (const genus of TAG_GENERA) expect(rules).toContain(genus.label);
    expect(rules).toContain("Nie eine Zutat");
    expect(rules).toContain("confidence");
  });
});

describe("import quality", () => {
  const line = (raw: string) =>
    normalizeDraft({ title: "T", servings: 2, ingredients: [raw], steps: [] }).recipe.ingredients[0];

  it("parses plain string ingredient lines", () => {
    expect(line("2 Äpfel")).toMatchObject({ amount: 2, unit: "stueck", name: "Äpfel" });
    expect(line("200 g Mehl")).toMatchObject({ amount: 200, unit: "g", name: "Mehl" });
    expect(line("Salz")).toMatchObject({ amount: null, unit: null, name: "Salz" });
    expect(line("1/2 TL Salz")).toMatchObject({ amount: 0.5, unit: "tl", name: "Salz" });
    expect(line("2-3 Äpfel")).toMatchObject({ amount: 2, unit: "stueck", name: "Äpfel" });
    expect(line("200g Mehl")).toMatchObject({ amount: 200, unit: "g", name: "Mehl" });
    expect(line("1 1/2 Tassen Milch")).toMatchObject({ amount: 1.5, unit: "tasse", name: "Milch" });
    expect(line("1 Prise Salz")).toMatchObject({ amount: 1, unit: "prise", name: "Salz" });
    expect(line("1 Dose Tomaten (400 g)")).toMatchObject({ amount: 1, unit: "dose", name: "Tomaten" });
    // No invented unit, no lost information.
    expect(line("2 Handvoll Spinat")).toMatchObject({
      amount: 2,
      unit: "stueck",
      name: "Handvoll Spinat",
    });
    // An object without a unit is a bare count too; without an amount no unit.
    const objectDraft = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: [{ amount: 3, name: "Eier" }, { unit: "g", name: "Mehl" }],
      steps: [],
    });
    expect(objectDraft.recipe.ingredients[0]).toMatchObject({ amount: 3, unit: "stueck", name: "Eier" });
    expect(objectDraft.recipe.ingredients[1]).toMatchObject({ amount: null, unit: null, name: "Mehl" });
  });

  it("estimates servings instead of silently assuming 4", () => {
    expect(estimateServings(2, 1)).toBe(1);
    expect(estimateServings(20, 10)).toBe(10);

    const small = normalizeDraft({ title: "T", ingredients: ["2 Äpfel"], steps: ["Äpfel essen."] });
    expect(small.servingsEstimated).toBe(true);
    expect(small.recipe.servings).toBe(1);
    expect(small.recipe.servings).not.toBe(4);

    const large = normalizeDraft({
      title: "T",
      ingredients: Array.from({ length: 20 }, (_, index) => `${index + 1} g Zutat ${index}`),
      steps: Array.from({ length: 10 }, () => "Alles verrühren."),
    });
    expect(large.servingsEstimated).toBe(true);
    expect(large.recipe.servings).toBe(10);
    expect(large.recipe.servings).not.toBe(4);

    const stated = normalizeDraft({
      title: "T",
      servings: "6",
      ingredients: ["Salz"],
      steps: ["Streuen."],
    });
    expect(stated.servingsEstimated).toBe(false);
    expect(stated.recipe.servings).toBe(6);
    expect(stated.warnings).not.toContain("portionen_fehlen");
  });

  it("orders ingredients by their first step mention", () => {
    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Butter", "Mehl", "Zucker", "Salz"],
      steps: ["Zucker und Butter verrühren.", "Mehl unterheben."],
    });
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual([
      "Butter",
      "Zucker",
      "Mehl",
      "Salz",
    ]);
    expect(result.recipe.ingredients.map((item) => item.position)).toEqual([0, 1, 2, 3]);

    const ordered = orderByFirstStepMention(
      [
        { position: 0, amount: 1, unit: "g", name: "Mehl" },
        { position: 1, amount: 1, unit: "g", name: "Zucker" },
      ],
      [{ position: 0, text: "Zucker sieben." }],
    );
    expect(ordered.map((item) => item.name)).toEqual(["Zucker", "Mehl"]);
    expect(ordered.map((item) => item.position)).toEqual([0, 1]);
  });

  it("reads a step duration from the text", () => {
    expect(durationFromStepText("20 Minuten kühlen")).toBe(1200);
    expect(durationFromStepText("ca. 10 Min.")).toBe(600);
    expect(durationFromStepText("1 Stunde")).toBe(3600);
    expect(durationFromStepText("90 Sekunden")).toBe(90);
    expect(durationFromStepText("2-3 Minuten")).toBe(120);
    expect(durationFromStepText("Alles verrühren.")).toBeNull();

    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Salz"],
      steps: ["20 Minuten kühlen.", { text: "Backen.", durationS: 900 }],
    });
    expect(result.recipe.steps[0]?.durationS).toBe(1200);
    expect(result.recipe.steps[1]?.durationS).toBe(900);
  });

  it("detects baking data only when the text states it", () => {
    const baking = detectBaking("Im vorgeheizten Backofen bei 180 °C Ober-/Unterhitze 35 Min. backen.");
    expect(baking.bakingTemperature).toContain("180");
    expect(baking.bakingTemperature).toContain("Ober-");
    expect(baking.bakingTime).toBe("35 Min.");

    const soup = detectBaking("Die Suppe 20 Minuten köcheln lassen, mit Salz abschmecken.");
    expect(soup).toEqual({ bakingTemperature: null, bakingTime: null });

    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Mehl"],
      steps: ["Im vorgeheizten Backofen bei 180 °C Umluft 35 Minuten backen."],
    });
    expect(result.recipe.bakingTemperature).toBe("180 °C Umluft");
    expect(result.recipe.bakingTime).toBe("35 Min.");
  });

  it("converts Fahrenheit to Celsius and rounds to 5", () => {
    expect(celsiusFromFahrenheit(350)).toBe(175);
    expect(celsiusFromFahrenheit(400)).toBe(205);
    expect(celsiusFromFahrenheit(375)).toBe(190);

    expect(detectBaking("Bake at 350 °F for 20 minutes.").bakingTemperature).toBe("175 °C");
    expect(detectBaking("Im Ofen bei 400 Grad Fahrenheit backen.").bakingTemperature).toBe("205 °C");
    // No scale named: 350 is above any Celsius oven, so it means Fahrenheit.
    expect(detectBaking("Bei 350 Grad backen.").bakingTemperature).toBe("175 °C");
    // A Celsius value above the oven range stays unknown, not clamped.
    expect(detectBaking("Bei 350 °C backen.").bakingTemperature).toBeNull();
  });

  it("finds a temperature that is only in the transcript", () => {
    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Mehl"],
      steps: ["Den Ofen vorheizen und den Teig backen."],
      transcript: "Heize den Backofen auf 180 Grad Ober-/Unterhitze vor.",
    });
    expect(result.recipe.bakingTemperature).toBe("180 °C Ober-/Unterhitze");
  });

  it("reads a bare high degree value as Fahrenheit in the text", () => {
    expect(convertTemperaturesToCelsius("Bei 350 Grad backen.")).toBe("Bei 175 °C backen.");
    expect(convertTemperaturesToCelsius("Bake at 400 °F.")).toBe("Bake at 205 °C.");
    // 250 fits a Celsius oven, so the scale stays implicit.
    expect(convertTemperaturesToCelsius("Bei 250 Grad backen.")).toBe("Bei 250 Grad backen.");
    expect(convertTemperaturesToCelsius("Bei 180 Grad Umluft backen.")).toBe("Bei 180 Grad Umluft backen.");

    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Mehl"],
      steps: ["Bei 350 degrees 20 Minuten backen."],
    });
    expect(result.recipe.steps[0]?.text).toBe("Bei 175 °C 20 Minuten backen.");
    expect(result.recipe.bakingTemperature).toBe("175 °C");
  });
});
