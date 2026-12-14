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
  FilterValidationError,
  ingredientKey,
  ingredientPattern,
  personLabels,
  personTokens,
  pruneUnknown,
  relaxVariants,
  validateFilter,
  widenWordTag,
} from "../src/filter";
import { cleanTagEntries, normalizeDraft, normalizeUnit, parseAmount, parseServings, tagPlan } from "../src/normalize";
import { TAG_GENERA, tagGenus, tagRulesText } from "../src/tags";
import {
  celsiusFromFahrenheit,
  convertTemperaturesToCelsius,
  detectBaking,
  durationFromStepText,
  estimateServings,
  isIngredientSectionHeader,
  orderByFirstStepMention,
  splitStepText,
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
    // A tag is a match, so confidence leads and the chosen sort follows.
    expect(sql).toContain("order by least(1.0,");
    expect(sql).toContain("r.created_at desc");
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

  it("keeps a compound that only names the food out of the avoidance", () => {
    // "Zuckerschoten" are pea pods, not sugar, and "Erdnussbutter" is not
    // butter. The compound match stays for every other compound.
    const { sql, params } = compileFilter({ ...base, ingredientsExclude: ["Zucker", "Butter"] }, ctx);
    expect(sql).toContain("<> all(");
    const arrays = params.filter((value): value is string[] => Array.isArray(value));
    expect(arrays.some((list) => list.includes("zuckerschot"))).toBe(true);
    expect(arrays.some((list) => list.includes("erdnussbutt"))).toBe(true);
  });

  it("keeps an excluded tag out of the result", () => {
    const { sql } = compileFilter({ ...base, tagsNone: ["vegetarisch"] }, ctx);
    expect(sql).toContain("not exists (select 1 from recipe_tags");
    expect(() => compileFilter({ ...base, tagsNone: ["gibt-es-nicht"] }, ctx)).toThrow(FilterValidationError);
  });

  it("looks in the title and description, never in the body text", () => {
    const { sql, params } = compileFilter({ ...base, text: ["Ofen"] }, ctx);
    expect(sql).toContain("r.title ~*");
    expect(sql).toContain("r.description ~*");
    expect(sql).not.toContain("raw_text");
    // A whole word, not a substring: "Reis" must not find "Preis" or "Reise".
    expect(params).toContain("(^|[^[:alnum:]])Ofen($|[^[:alnum:]])");
  });

  it("finds a long word inside a compound title", () => {
    const { params } = compileFilter({ ...base, text: ["Plätzchen"] }, ctx);
    const pattern = params.find((value) => typeof value === "string" && value.includes("tzch"));
    expect(pattern).toBeDefined();
    const found = new RegExp(String(pattern), "i");
    // "Schokoplätzchen" and "Plätzchenkugeln" both match, and so does the
    // typed form without the umlaut.
    expect(found.test("Schokoplätzchen")).toBe(true);
    expect(found.test("Plätzchenkugeln")).toBe(true);
    expect(found.test("Plaetzchen")).toBe(true);
    expect(found.test("Weihnachtsgebäck")).toBe(false);
  });

  it("keeps a short search word whole, so Ei does not find Eis", () => {
    const { params } = compileFilter({ ...base, text: ["Ei"] }, ctx);
    expect(params).toContain("(^|[^[:alnum:]])Ei($|[^[:alnum:]])");
  });

  it("keeps the words of a two-word phrase together", () => {
    const { params } = compileFilter({ ...base, text: ["im Ofen"] }, ctx);
    const pattern = params.find((value) => typeof value === "string" && value.includes("im"));
    const found = new RegExp(String(pattern), "i");
    expect(found.test("im Ofen backen")).toBe(true);
    expect(found.test("im  Ofen")).toBe(true);
  });

  it("finds the singular form of a plural search word", () => {
    const { params } = compileFilter({ ...base, text: ["Torten"] }, ctx);
    const pattern = params.find((value) => typeof value === "string" && value.includes("tort"));
    const found = new RegExp(String(pattern), "i");
    expect(found.test("Torte")).toBe(true);
    expect(found.test("Torten")).toBe(true);
    expect(found.test("Tortellini")).toBe(true);
  });

  it("drops the word that only looks like a compound", () => {
    const { sql, params } = compileFilter({ ...base, text: ["Torte"] }, ctx);
    const lookalike = params.find((value) => typeof value === "string" && value.includes("tortellini"));
    expect(lookalike).toBe("(tortellini|tortelloni)");
    expect(sql).toContain("r.title !~*");
    expect(sql).toContain("r.description !~*");
    const { params: apfel } = compileFilter({ ...base, text: ["Äpfel"] }, ctx);
    expect(apfel.some((value) => typeof value === "string" && value.includes("apfelsine"))).toBe(true);
    // The plural meets the same guard through the shared stem.
    const { params: plural } = compileFilter({ ...base, text: ["Torten"] }, ctx);
    expect(plural.some((value) => typeof value === "string" && value.includes("tortellini"))).toBe(true);
  });

  it("widens a one-word tag answer to tag or title word", () => {
    const filter = widenWordTag({ ...base, tagsAll: ["plaetzchen"] }, "Plätzchen");
    expect(filter.tagsAll).toEqual([]);
    expect(filter.logic).toEqual({ or: [{ tag: "plaetzchen" }, { text: "Plätzchen" }] });
  });

  it("widens a tag from tagsAny the same way", () => {
    const filter = widenWordTag({ ...base, tagsAny: ["plaetzchen"] }, "plätzchen");
    expect(filter.tagsAny).toEqual([]);
    expect(filter.logic).toEqual({ or: [{ tag: "plaetzchen" }, { text: "plätzchen" }] });
  });

  it("widens a tag given as the only tree leaf", () => {
    const filter = widenWordTag({ ...base, logic: { tag: "plaetzchen" } }, "Plätzchen");
    expect(filter.logic).toEqual({ or: [{ tag: "plaetzchen" }, { text: "Plätzchen" }] });
  });

  it("leaves a wish with more than one word alone", () => {
    const filter = widenWordTag({ ...base, tagsAll: ["plaetzchen"] }, "Plätzchen backen");
    expect(filter.logic).toBeNull();
    expect(filter.tagsAll).toEqual(["plaetzchen"]);
  });

  it("leaves a tag answer alone when another condition is set", () => {
    const filter = widenWordTag({ ...base, tagsAll: ["plaetzchen"], maxMinutes: 30 }, "Plätzchen");
    expect(filter.logic).toBeNull();
    expect(filter.tagsAll).toEqual(["plaetzchen"]);
  });

  it("leaves an unrelated tag alone", () => {
    const filter = widenWordTag({ ...base, tagsAll: ["vegetarisch"] }, "Plätzchen");
    expect(filter.logic).toBeNull();
    expect(filter.tagsAll).toEqual(["vegetarisch"]);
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
    const block = sql.slice(sql.indexOf("(r.title ~*"));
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
    expect(sql).toMatch(/\(r\.title ~\* .* or exists \(select 1 from recipe_ingredients/);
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
    // The confidence weighs the similarity, so it leads and holds the score.
    expect(sql).toContain("order by least(1.0, ((3 * least(1.0, (3 * (select coalesce(sum(rt.weight * rt2.weight)");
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

  it("ranks a title hit above a description hit", () => {
    const { orderBy, confidenceSql } = compileFilter({ ...base, text: ["Ofen"] }, ctx);
    expect(confidenceSql).toContain("greatest(case when r.title ~*");
    expect(confidenceSql).toContain("then 4 else 0 end");
    expect(confidenceSql).toContain("then 2 else 0 end");
    expect(orderBy.startsWith("least(1.0,")).toBe(true);
    expect(orderBy).toContain("/ 4.0) desc");
  });

  it("does not let an or-group rank by its weakest branch", () => {
    const { confidenceSql } = compileFilter(
      { ...base, logic: { or: [{ tag: "vegetarisch" }, { text: "Ofen" }] } },
      ctx,
    );
    // A tag earns 1, the word earns up to 4, and only 4 is a full hit.
    expect(confidenceSql).toContain("/ 4.0");
  });

  it("leaves the chosen sort alone when the wish has nothing to match", () => {
    const { orderBy, confidenceSql } = compileFilter({ ...base, owner: "me" }, ctx);
    expect(confidenceSql).toBeNull();
    expect(orderBy).toBe("r.created_at desc, r.id desc");
  });

  it("treats a wildcard in a word as a letter", () => {
    const { params } = compileFilter({ ...base, text: ["50%"] }, ctx);
    expect(params).toContain("(^|[^[:alnum:]])50%($|[^[:alnum:]])");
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
    // No invented unit, no lost information: a vague measure stays a note.
    expect(line("2 Handvoll Spinat")).toMatchObject({
      amount: 2,
      unit: null,
      name: "Spinat",
      note: "2 Handvoll",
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
    // Source order: the draft keeps the author's list.
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual([
      "Butter",
      "Mehl",
      "Zucker",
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

  it("reads durations in the languages of the sources", () => {
    expect(durationFromStepText("Cook for 8-10 minutes.")).toBe(480);
    expect(durationFromStepText("Simmer for 2 hours.")).toBe(7200);
    expect(durationFromStepText("Cuire 20 minutes.")).toBe(1200);
    expect(durationFromStepText("Bake at 180C for 25 minutes.")).toBe(1500);
    expect(durationFromStepText("Hornear 30 minutos.")).toBe(1800);
    expect(durationFromStepText("1:30 Std. schmoren.")).toBe(5400);
    expect(durationFromStepText("2&nbsp;Stunden schmoren.")).toBe(7200);
  });

  it("takes the duration of the main cooking verb", () => {
    // A quick sear comes first; the braise is the duration that matters.
    expect(durationFromStepText("Fleisch 5 Minuten anbraten, dann 2 Stunden schmoren.")).toBe(7200);
    // Knead, then proof: the proof is the wait.
    expect(durationFromStepText("Knåda degen i 5–10 min. Låt degen jäsa i ca 1 tim.")).toBe(3600);
    // Two durations of the same weight: the longer one is the step.
    expect(durationFromStepText("Cook for 1 minute, then cook for 8–10 minutes.")).toBe(480);
  });

  it("does not turn a reminder or a clock time into a timer", () => {
    expect(durationFromStepText("Fleisch 1 Std. vor dem Braten aus dem Kühlschrank nehmen.")).toBeNull();
    expect(durationFromStepText("Um 14:30 servieren.")).toBeNull();
  });

  it("orders inside a section and drops the heading", () => {
    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["FOR THE SALAD", "Gurke", "Tomate", "FOR THE DRESSING", "Öl", "Essig"],
      steps: ["Öl und Essig verrühren.", "Tomate und Gurke schneiden."],
    });
    // No heading stays in the list and the source order holds inside a section.
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual(["Gurke", "Tomate", "Öl", "Essig"]);
  });

  it("never saves a section heading as an ingredient", () => {
    const result = normalizeDraft({
      title: "T",
      servings: 4,
      ingredients: ["FOR THE MARINADE", "200 ml Joghurt", "TO SERVE", "1 Bund Koriander"],
      steps: ["Joghurt verrühren.", "Koriander streuen."],
    });
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual(["Joghurt", "Koriander"]);
  });

  it("reads the yield the source states", () => {
    expect(parseServings("Serves 4")).toEqual({ servings: 4, range: null });
    expect(parseServings("Makes 7 little puddings")).toEqual({ servings: 7, range: null });
    expect(parseServings("6–8 porsjoner")).toEqual({ servings: 6, range: [6, 8] });
    expect(parseServings("4 kişilik")).toEqual({ servings: 4, range: null });
    expect(parseServings("8 Personen")).toEqual({ servings: 8, range: null });
    expect(parseServings("4 persone")).toEqual({ servings: 4, range: null });
    expect(parseServings(12)).toEqual({ servings: 12, range: null });
    expect(parseServings(["6", "6 persons"])).toEqual({ servings: 6, range: null });
    expect(parseServings("keine Angabe")).toBeNull();

    // A weight, a time, a size and a container are no yield.
    expect(parseServings("250 g")).toBeNull();
    expect(parseServings("2 Stunden")).toBeNull();
    expect(parseServings("1 Liter")).toBeNull();
    expect(parseServings("250–300 g")).toBeNull();
    expect(parseServings("1 Springform (26 cm)")).toBeNull();
    expect(parseServings("12 Cupcakes")).toEqual({ servings: 12, range: null });

    const draft = normalizeDraft({
      title: "T",
      servings: "Serves 4",
      ingredients: ["1 kg Kartoffeln"],
      steps: ["Kochen."],
    });
    expect(draft.recipe.servings).toBe(4);
    expect(draft.servingsEstimated).toBe(false);

    const range = normalizeDraft({
      title: "T",
      servings: "6–8 porsjoner",
      ingredients: ["1 kg Kartoffeln"],
      steps: ["Kochen."],
    });
    expect(range.recipe.servings).toBe(6);
    expect(range.recipe.servingsMax).toBe(8);
    expect(range.warnings).not.toContain("portionen_bereich:6–8");

    // A weight in the yield field is no yield: the draft estimates instead.
    const weight = normalizeDraft({
      title: "T",
      servings: "250 g",
      ingredients: ["200 g Mehl"],
      steps: ["Backen."],
    });
    expect(weight.servingsEstimated).toBe(true);
    expect(weight.recipe.servings).toBeLessThan(100);
  });

  it("cleans entities and tags out of the text", () => {
    const result = normalizeDraft({
      title: "Marion&#039;s Kitchen",
      servings: 2,
      ingredients: ["200&nbsp;g&nbsp;Mehl", "<span>2</span> EL Öl"],
      steps: ["Alles&nbsp;mischen &amp; ruhen lassen."],
    });
    expect(result.recipe.title).toBe("Marion's Kitchen");
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual(["Mehl", "Öl"]);
    expect(result.recipe.steps[0]?.text).toBe("Alles mischen & ruhen lassen.");
    expect(JSON.stringify(result.recipe)).not.toMatch(/&nbsp;|&#|<span>/);
  });

  it("warns when the source states amounts and the draft lost them", () => {
    const lost = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Salz", "Pfeffer", "Öl", "Mehl"],
      steps: ["Alles mischen."],
      rawText: "200 g Mehl, 100 g Zucker, 50 g Butter, 2 Eier",
    });
    expect(lost.warnings).toContain("zutaten_ohne_menge");

    const faithful = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["Salz", "Pfeffer", "Öl", "Mehl"],
      steps: ["Alles mischen."],
      rawText: "Salz, Pfeffer, Öl und Mehl nach Gefühl.",
    });
    expect(faithful.warnings).not.toContain("zutaten_ohne_menge");
  });

  it("warns when the draft is not German", () => {
    const swedish = normalizeDraft({
      title: "Kanelbullar",
      servings: 2,
      ingredients: ["50 g jäst", "5 dl mjölk", "150 g smör"],
      steps: ["Låt degen jäsa under duk."],
      sourceLang: "sv",
    });
    expect(swedish.warnings).toContain("uebersetzung_fehlt");

    const german = normalizeDraft({
      title: "Kartoffelsuppe",
      servings: 2,
      ingredients: ["1 kg Kartoffeln", "1 Bund Lauch"],
      steps: ["Die Kartoffeln mit dem Lauch in der Brühe kochen."],
      sourceLang: "en",
    });
    expect(german.warnings).not.toContain("uebersetzung_fehlt");
  });

  it("raises no translation warning without a mark of another language", () => {
    // An ingredient list and short imperative steps carry no function word.
    // That is no evidence of a foreign language.
    const neutral = normalizeDraft({
      title: "Kartoffelsuppe",
      ingredients: ["1 kg Kartoffeln", "1 Bund Lauch"],
      steps: ["Verrühren.", "Backen.", "Servieren."],
    });
    expect(neutral.warnings).not.toContain("uebersetzung_fehlt");

    const english = normalizeDraft({
      title: "Scones",
      ingredients: ["200 g flour", "50 g butter"],
      steps: ["Mix the flour and the butter, then bake."],
    });
    expect(english.warnings).toContain("uebersetzung_fehlt");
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
    // "Grad" names a Celsius country, so a high value stays as the source wrote
    // it: a German pizza recipe says "400 Grad" and means 400 °C.
    expect(detectBaking("Bei 350 Grad backen.").bakingTemperature).toBe("350 °C");
    // A value above any real oven stays unknown, not clamped.
    expect(detectBaking("Bei 700 °C backen.").bakingTemperature).toBeNull();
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
    // "Grad" is a Celsius word: a high value stays as stated.
    expect(convertTemperaturesToCelsius("Bei 350 Grad backen.")).toBe("Bei 350 Grad backen.");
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

  it("reads the temperature without a degree sign", () => {
    expect(detectBaking("Bake at 180C for 20 minutes.").bakingTemperature).toBe("180 °C");
    expect(detectBaking("Bake at 200 C for 20 minutes.").bakingTemperature).toBe("200 °C");
  });

  it("ignores a heat mode the source advises against", () => {
    const baking = detectBaking(
      "Ofen auf 180 Grad vorheizen (Umluft nicht empfehlenswert). Zugedeckt 90 Minuten schmoren.",
    );
    expect(baking.bakingTemperature).toBe("180 °C");
    expect(baking.bakingTemperature).not.toContain("Umluft");
  });

  it("takes no bake time from a pan or a pot", () => {
    // "back to the pan" is not an oven, and a Dutch oven is a pot.
    expect(detectBaking("Add the chicken back to the pan and cook for 5 minutes.").bakingTime).toBeNull();
    expect(detectBaking("Blend it in the Dutch oven for about 2 minutes.").bakingTime).toBeNull();
    expect(detectBaking("Soften the onions in the pan for 5 to 6 minutes.").bakingTime).toBeNull();
  });
});

/** Evaluation run 2 found these in the temperature, baking and timer code. */
describe("import quality — run 2 fixes", () => {
  it("converts a Fahrenheit temperature without leaving the scale behind", () => {
    expect(convertTemperaturesToCelsius("Preheat the oven to 350 degrees F.")).toBe("Preheat the oven to 175 °C.");
    expect(convertTemperaturesToCelsius("heat the oven to 425ºF")).toBe("heat the oven to 220 °C");
    expect(convertTemperaturesToCelsius("110°C/225°F for 20 min")).toBe("110 °C for 20 min");
    expect(convertTemperaturesToCelsius("200°C/400°F")).toBe("200 °C");
  });

  it("reads the oven temperature and time in French, Spanish, Portuguese and Polish", () => {
    expect(detectBaking("Préchauffez le four à 120°C et cuire pendant 7 heures.")).toEqual({
      bakingTemperature: "120 °C",
      bakingTime: "420 Min.",
    });
    expect(detectBaking("Hornear a 180°C durante 35 minutos.").bakingTemperature).toBe("180 °C");
    expect(detectBaking("Leve ao forno a 250°C por 20 minutos.")).toEqual({
      bakingTemperature: "250 °C",
      bakingTime: "20 Min.",
    });
    expect(detectBaking("Piec w 200°C przez 20 minut.").bakingTime).toBe("20 Min.");
  });

  it("does not read a baking tray as an oven", () => {
    expect(detectBaking("Place them on a large baking tray and rest for 10 minutes.")).toEqual({
      bakingTemperature: null,
      bakingTime: null,
    });
  });

  it("reads a timer in Danish, Vietnamese and Greek", () => {
    expect(durationFromStepText("Lad den hæve i ca. 1 time.")).toBe(3600);
    expect(durationFromStepText("Nấu trong 5 phút.")).toBe(300);
    expect(durationFromStepText("Σιγοβράζουμε για 20 λεπτά.")).toBe(1200);
  });

  it("does not read a dish name as a timer", () => {
    expect(durationFromStepText("Notre gigot de 7 heures est prêt.")).toBeNull();
    expect(durationFromStepText("Enfourner et cuire pendant 7 heures.")).toBe(25200);
  });

  it("keeps the lower bound of a French yield range", () => {
    expect(parseServings("6 à 8 personnes")).toEqual({ servings: 6, range: [6, 8] });
  });

  it("treats a bare group noun as a section heading", () => {
    expect(isIngredientSectionHeader("Garnering")).toBe(true);
    expect(isIngredientSectionHeader("Gurke")).toBe(false);
    // A list written in capitals is still a list.
    for (const item of ["SALT", "EGGS", "MEHL", "OLIVE OIL", "SALT AND PEPPER"]) {
      expect(isIngredientSectionHeader(item)).toBe(false);
    }
    for (const heading of ["FOR THE MARINADE", "TO SERVE", "FILLING", "STREUSEL"]) {
      expect(isIngredientSectionHeader(heading)).toBe(true);
    }
  });
});

describe("import quality — more source languages", () => {
  it("reads an oven value in Spanish, Danish and Swedish", () => {
    expect(detectBaking("Hornea durante 40 minutos a 180 grados.").bakingTemperature).toBe("180 °C");
    expect(detectBaking("Bag ved 200 grader i 20 minutter.")).toEqual({ bakingTemperature: "200 °C", bakingTime: "20 Min." });
    expect(detectBaking("Sätt ugnen på 225°.").bakingTemperature).toBe("225 °C");
  });

  it("reads '1½ tim' as 90 minutes, not 60", () => {
    expect(durationFromStepText("Låt jäsa i ca 1½ tim.")).toBe(5400);
  });

  it("reads a Spanish range from its lower bound and an English range in its bake time", () => {
    expect(durationFromStepText("Cocer durante 5 a 10 minutos.")).toBe(300);
    expect(detectBaking("Bake 8-10 minutes in the oven.").bakingTime).toBe("8–10 Min.");
  });

  it("reads a yield behind a hedge", () => {
    expect(parseServings("ca 60 st")).toEqual({ servings: 60, range: null });
    expect(parseServings("about 6 portions")).toEqual({ servings: 6, range: null });
  });
});

describe("import quality — timer forms", () => {
  it("reads a duration written as a word", () => {
    expect(durationFromStepText("Cook for three minutes.")).toBe(180);
    expect(durationFromStepText("Simmer for at least four hours.")).toBe(14400);
    expect(durationFromStepText("Simmer for twenty minutes.")).toBe(1200);
  });

  it("adds an hour and minutes into one length", () => {
    expect(durationFromStepText("After 1 hr 30 mins, remove.")).toBe(5400);
    expect(durationFromStepText("Nach 1 Stunde 30 Minuten herausnehmen.")).toBe(5400);
  });

  it("keeps the lower bound of a range or a slash pair", () => {
    expect(durationFromStepText("Braise 1 1/2 to 2 minutes.")).toBe(90);
    expect(durationFromStepText("Cuire 10/15 minutes.")).toBe(600);
  });

  it("keeps a bake time range", () => {
    expect(detectBaking("Hornea de 40 a 50 minutos a 180 grados.").bakingTime).toBe("40–50 Min.");
  });
});

/**
 * A German pizza oven says "400 Grad" and means Celsius. A bare high number is
 * Fahrenheit only in an English line. "Vor 20 Minuten" is a lead time, not a
 * cooking time.
 */
describe("import quality — scale and lead time false positives", () => {
  it("keeps a high Grad value in a German line", () => {
    expect(convertTemperaturesToCelsius("Ofen auf 400 Grad vorheizen.")).toBe("Ofen auf 400 Grad vorheizen.");
    expect(convertTemperaturesToCelsius("Bei 400 Grad backen.")).toBe("Bei 400 Grad backen.");
    expect(detectBaking("Ofen auf 400 Grad vorheizen.", "Pizza 15 Minuten backen.").bakingTemperature).toBe("400 °C");
  });

  it("still converts an English Fahrenheit value", () => {
    expect(convertTemperaturesToCelsius("Bake at 350 degrees.")).toBe("Bake at 175 °C.");
    expect(convertTemperaturesToCelsius("Backe bei 350°F.")).toBe("Backe bei 175 °C.");
  });

  it("does not read a lead time as a duration", () => {
    expect(durationFromStepText("Vor 20 Minuten den Ofen vorheizen.")).toBeNull();
    expect(durationFromStepText("20 Minuten backen.")).toBe(1200);
    expect(durationFromStepText("Vor dem Backen 20 Minuten kühlen.")).toBe(1200);
    // The postfix order means the same thing, and a durative verb keeps the
    // duration; a reminder in front of the phrase still does not count.
    expect(durationFromStepText("Den Teig 20 Minuten vor dem Backen kühlen.")).toBe(1200);
    expect(durationFromStepText("Fleisch 1 Std. vor dem Braten aus dem Kühlschrank nehmen.")).toBeNull();
    // A later clause is the duration that counts, never the lead time.
    expect(
      durationFromStepText("Fleisch 1 Std. vor dem Braten aus dem Kühlschrank nehmen. Danach 20 Minuten backen."),
    ).toBe(1200);
    expect(durationFromStepText("Den Ofen 1 Std. vor dem Backen vorheizen. Dann 30 Minuten backen.")).toBe(1800);
    expect(durationFromStepText("Den Ofen 1 Std. vor dem Backen vorheizen, dann 30 Minuten backen.")).toBe(1800);
    // The same holds when a conjunction joins the clauses.
    expect(
      durationFromStepText("Fleisch 1 Std. vor dem Braten aus dem Kühlschrank nehmen und 20 Minuten backen."),
    ).toBe(1200);
    expect(durationFromStepText("Den Ofen 1 Std. vor dem Backen vorheizen und 30 Minuten backen.")).toBe(1800);
    // "for 20 minutes before serving": the preposition binds the time to the verb,
    // also with a modifier in between.
    expect(durationFromStepText("Chill for 20 minutes before serving.")).toBe(1200);
    expect(durationFromStepText("Chill for about 20 minutes before serving.")).toBe(1200);
    expect(durationFromStepText("Bake for another 10 minutes before serving.")).toBe(600);
    expect(durationFromStepText("Chill for approx. 20 minutes before serving.")).toBe(1200);
    // Any modifier works, not a fixed list.
    expect(durationFromStepText("Chill for up to 20 minutes before serving.")).toBe(1200);
    // A number between the preposition and the duration is another object, but
    // an oven setting or a tin size before it is not.
    expect(durationFromStepText("Für 4 Portionen 1 Stunde vor dem Braten salzen.")).toBeNull();
    expect(durationFromStepText("Bake at 180 °C for 20 minutes before serving.")).toBe(1200);
    expect(durationFromStepText("Roast at 200 °C for 1 hour before serving.")).toBe(3600);
    expect(durationFromStepText("Preheat at 200 °C for 20 minutes before baking.")).toBe(1200);
    expect(durationFromStepText("Bake in a 20 cm tin for 20 minutes before serving.")).toBe(1200);
    // "10:00 Uhr" is a time of day, not ten hours.
    expect(durationFromStepText("Um 10:00 Uhr den Ofen vorheizen und 30 Minuten backen.")).toBe(1800);
    // "or up to 8 hours" is an upper bound: the stated minimum is the time.
    expect(durationFromStepText("Let the chicken marinate for at least 30 minutes or up to 8 hours.")).toBe(1800);
    expect(durationFromStepText("1:30 Std. schmoren.")).toBe(5400);
  });

  it("reads a longer degree word with an explicit Fahrenheit scale", () => {
    for (const line of ["400 grados Fahrenheit", "400 grader Fahrenheit", "400 gradi Fahrenheit", "400 grados F"]) {
      expect(detectBaking(`Hornee a ${line}.`).bakingTemperature).toBe("205 °C");
      expect(convertTemperaturesToCelsius(line)).toBe("205 °C");
    }
    // "Celsius" in the same longer word stays as stated.
    expect(convertTemperaturesToCelsius("400 grados Celsius")).toBe("400 grados Celsius");
  });

  it("reads a baking time that ends with an abbreviation dot", () => {
    expect(detectBaking("Den Teig 35 Min. backen.").bakingTime).toBe("35 Min.");
    expect(detectBaking("Den Teig 35 Minuten backen.").bakingTime).toBe("35 Min.");
  });

  it("keeps an all-caps ingredient and drops only a whole heading row", () => {
    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: ["SOY SAUCE", "2 EGGS", "ICING SUGAR", "TOMATO SAUCE", "FILLING", "OLIVE OIL"],
      steps: ["Kochen."],
    });
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual([
      "SOY SAUCE",
      "EGGS",
      "ICING SUGAR",
      "TOMATO SAUCE",
      "OLIVE OIL",
    ]);
  });

  it("converts a structured unit with its factor", () => {
    const result = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: [
        { amount: 8, unit: "oz", name: "beef" },
        { amount: 2, unit: "cup", name: "milk" },
        { amount: 3, unit: "tbsp", name: "oil" },
      ],
      steps: ["Kochen."],
      sourceLang: "en-GB",
    });
    // A structured cup follows the page language, like the string path.
    expect(result.recipe.ingredients).toMatchObject([
      { amount: 225, unit: "g", name: "beef" },
      { amount: 500, unit: "ml", name: "milk" },
      { amount: 3, unit: "el", name: "oil" },
    ]);
    const us = normalizeDraft({
      title: "T",
      servings: 2,
      ingredients: [{ amount: 2, unit: "cup", name: "milk" }],
      steps: ["Kochen."],
      sourceLang: "en-US",
    });
    expect(us.recipe.ingredients[0]).toMatchObject({ amount: 480, unit: "ml" });
  });

  it("passes the source language to a cup on the draft path", () => {
    const gb = normalizeDraft({ title: "T", servings: 2, ingredients: ["1 cup milk"], steps: ["Kochen."], sourceLang: "en-GB" });
    expect(gb.recipe.ingredients[0]).toMatchObject({ amount: 250, unit: "ml", name: "milk" });
    const us = normalizeDraft({ title: "T", servings: 2, ingredients: ["1 cup milk"], steps: ["Kochen."], sourceLang: "en-US" });
    expect(us.recipe.ingredients[0]).toMatchObject({ amount: 240, unit: "ml", name: "milk" });
  });
});

/**
 * One step holds one action. A step that sears and then bakes carries two
 * durations and two settings, so the rule that reads them sees one at a time.
 */
describe("import quality — one step, one action", () => {
  it("splits at a sentence end and at a strong join", () => {
    expect(splitStepText("5 Minuten anbraten, dann 20 Minuten backen.")).toEqual([
      "5 Minuten anbraten",
      "20 Minuten backen",
    ]);
    expect(splitStepText("Teig kneten. Ofen vorheizen.")).toEqual(["Teig kneten", "Ofen vorheizen"]);
    expect(splitStepText("Den Ofen 1 Stunde vorheizen und dann backen.")).toEqual([
      "Den Ofen 1 Stunde vorheizen",
      "backen",
    ]);
    // A comma alone, an abbreviation dot and a short part never split.
    expect(splitStepText("Salz und Pfeffer mischen.")).toEqual(["Salz und Pfeffer mischen."]);
    expect(splitStepText("Den Teig 35 Min. backen.")).toEqual(["Den Teig 35 Min. backen."]);
  });

  it("gives the sear and the bake their own time", () => {
    const result = normalizeDraft({
      title: "T",
      ingredients: ["500 g Fisch"],
      steps: ["5 Minuten in der Pfanne anbraten, dann im Ofen 20 Minuten backen."],
    });
    expect(result.recipe.steps.map((step) => step.text)).toEqual([
      "5 Minuten in der Pfanne anbraten",
      "im Ofen 20 Minuten backen",
    ]);
    expect(result.recipe.bakingTime).toBe("20 Min.");
  });

  it("keeps a melting temperature out of the bake setting", () => {
    const result = normalizeDraft({
      title: "T",
      ingredients: ["100 g Schokolade"],
      steps: [
        "Die Schokolade bei 50 °C schmelzen. Den Backofen auf 180 °C vorheizen und 25 Minuten backen.",
      ],
    });
    expect(result.recipe.bakingTemperature).toBe("180 °C");
    expect(result.recipe.bakingTime).toBe("25 Min.");
  });
});

describe("content check", () => {
  it("keeps an all-caps food the review names", () => {
    const rows = ["SALSA", "TEIG", "2 Tomaten"];
    const plain = normalizeDraft({ title: "T", ingredients: rows, steps: ["Mischen."] });
    expect(plain.recipe.ingredients.map((item) => item.name)).toEqual(["Tomaten"]);

    const checked = normalizeDraft(
      { title: "T", ingredients: rows, steps: ["Mischen."] },
      { review: { servings: null, ingredientRows: ["SALSA"], ovenScale: null } },
    );
    expect(checked.recipe.ingredients.map((item) => item.name)).toEqual(["SALSA", "Tomaten"]);
  });

  it("never revives a plain-words heading", () => {
    const result = normalizeDraft(
      { title: "T", ingredients: ["FOR THE SALAD", "Gurke"], steps: ["Mischen."] },
      { review: { servings: null, ingredientRows: ["FOR THE SALAD"], ovenScale: null } },
    );
    expect(result.recipe.ingredients.map((item) => item.name)).toEqual(["Gurke"]);
  });

  it("uses the reviewed yield and marks it estimated", () => {
    const result = normalizeDraft(
      { title: "T", ingredients: ["200 g Mehl"], steps: ["Backen."] },
      { review: { servings: 12, ingredientRows: null, ovenScale: null } },
    );
    expect(result.recipe.servings).toBe(12);
    expect(result.servingsEstimated).toBe(true);
  });

  it("reads a bare degrees in the scale the review names", () => {
    const uk = normalizeDraft(
      {
        title: "Pizza",
        ingredients: ["500 g Mehl"],
        steps: ["Bei 400 degrees backen."],
      },
      { review: { servings: null, ingredientRows: null, ovenScale: "C" } },
    );
    expect(uk.recipe.bakingTemperature).toBe("400 °C");

    const us = normalizeDraft(
      { title: "Cake", ingredients: ["200 g Mehl"], steps: ["Bake at 350 degrees."] },
      { review: { servings: null, ingredientRows: null, ovenScale: "F" } },
    );
    expect(us.recipe.bakingTemperature).toBe("175 °C");
  });

  it("takes the actions the review reads inside a step", () => {
    // The rule has no cut for "und anschließend"; the check reads two timed
    // actions here and gives the bake its own step and time.
    const result = normalizeDraft(
      {
        title: "T",
        ingredients: ["500 g Fisch"],
        steps: ["Den Fisch 5 Minuten anbraten und anschließend im Ofen 20 Minuten backen."],
      },
      {
        review: {
          servings: null,
          ingredientRows: null,
          ovenScale: null,
          stepParts: [
            {
              index: 0,
              parts: ["Den Fisch 5 Minuten anbraten", "im Ofen 20 Minuten backen."],
            },
          ],
        },
      },
    );
    expect(result.recipe.steps.map((step) => step.text)).toEqual([
      "Den Fisch 5 Minuten anbraten",
      "im Ofen 20 Minuten backen.",
    ]);
    expect(result.recipe.bakingTime).toBe("20 Min.");
  });

  it("keeps preparation with the action it serves", () => {
    // Washing, drying and salting name no time and no temperature: the step
    // stays one, even when the check offers three parts.
    const steps = ["Fisch waschen, trocken tupfen, salzen und im Ofen 20 Minuten backen."];
    const result = normalizeDraft(
      { title: "T", ingredients: ["500 g Fisch"], steps },
      {
        review: {
          servings: null,
          ingredientRows: null,
          ovenScale: null,
          stepParts: [
            {
              index: 0,
              parts: ["Fisch waschen", "trocken tupfen, salzen", "im Ofen 20 Minuten backen."],
            },
          ],
        },
      },
    );
    expect(result.recipe.steps.map((step) => step.text)).toEqual(steps);
    expect(result.recipe.bakingTime).toBe("20 Min.");
  });

  it("keeps the words of a step the source timed", () => {
    const result = normalizeDraft(
      {
        title: "T",
        ingredients: ["500 g Fisch"],
        steps: [{ text: "Fisch 5 Minuten anbraten, dann backen.", durationS: 300 }],
      },
      {
        review: {
          servings: null,
          ingredientRows: null,
          ovenScale: null,
          stepParts: [{ index: 0, parts: ["Fisch 5 Minuten anbraten", "backen."] }],
        },
      },
    );
    expect(result.recipe.steps).toHaveLength(1);
    expect(result.recipe.steps[0]?.durationS).toBe(300);
  });
});
