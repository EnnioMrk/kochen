import type { FilterDsl, FilterNode } from "@rezeptor/contracts";
import { visibleRecipeSql } from "./visibility";
import { slugifyTag } from "./tags";

/** A tree deeper than this, or larger, is not a wish any more. */
const MAX_DEPTH = 5;
const MAX_NODES = 40;

export class FilterValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FilterValidationError";
  }
}

export type FilterContext = {
  viewerId: string;
  friendIds: string[];
  /** Tokens the model may use for a person, mapped to user ids. `me` is always present. */
  persons: Record<string, string>;
  knownTags: string[];
  /** The recipe the wish called similar, already resolved by the caller. */
  similarToId?: string | null;
};

export type CompiledFilter = {
  sql: string;
  params: unknown[];
  whereSql: string;
  orderBy: string;
  /** The similarity score, when the wish named a recipe to compare with. */
  scoreSql: string | null;
  /** How well a row matches the wish, 0 to 1. Null when nothing can match. */
  confidenceSql: string | null;
};

/**
 * A compound that names a food without holding it. German compounds are
 * head-final: "Zuckerschoten" are pea pods, not sugar, and "Erdnussbutter" is
 * peanut butter, not butter. An avoidance scans compound names, so without
 * this table a wish "ohne Zucker" hides a sugar-snap-pea recipe. The values are
 * `ingredient_key` values of the whole compound.
 */
const COMPOUND_WITHOUT_THE_FOOD: Record<string, string[]> = {
  zuck: ["zuckerschot", "zuckermai", "zuckererbs"],
  butt: ["erdnussbutt", "mandelbutt", "nussbutt", "kakaobutt", "kokosbutt", "sheabutt"],
  milch: [
    "kokosmilch", "mandelmilch", "hafermilch", "sojamilch", "reismilch",
    "cashewmilch", "hanfmilch", "dinkelmilch",
  ],
};

/**
 * Words that only look like a compound of the search stem. "Torte" must not
 * show "Tortellini" and "Apfel" must not show "Apfelsine". Each entry is the
 * whole field word to drop. The key is `lookalikeKey` of the stem, so "Torte"
 * and "Torten" share the key "tort".
 */
const LOOKALIKE: Record<string, string[]> = {
  apfel: ["apfelsine", "apfelsinen"],
  butter: ["butterblume", "butterblumen", "butterfass"],
  kuch: ["kuchengabel", "kuchengabeln"],
  nudel: ["nudelholz"],
  salat: ["salatbesteck", "salatgurke", "salatgurken"],
  supp: ["suppengrun", "suppengrün", "suppenpulver", "suppenwurfel", "suppenwürfel"],
  tort: ["tortellini", "tortelloni"],
};

/**
 * The part of a single search word that carries its meaning: one plural
 * ending goes, so "Torten" and "Torte" meet on "tort". A stem shorter than
 * four letters keeps the whole word ("Ei" stays "Ei").
 */
function searchStem(word: string): string {
  const lower = word.trim().toLowerCase();
  if (/\s/.test(lower)) return lower;
  const stem = lower.replace(/(en|es|e|n)$/, "");
  return stem.length >= 4 ? stem : lower;
}

/** The lookalike key: the stem with case, umlaut spelling and ß/ss folded. */
function lookalikeKey(word: string): string {
  return searchStem(word)
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss")
    .replace(/ss/g, "s")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * What one hit is worth when ranking. A title hit beats a description hit,
 * an exact ingredient beats a compound, and a named recipe with a high share
 * beats a loose one. The confidence of a row is its earned weight over the
 * weight of a perfect match, so 1.0 means every condition hit at its best.
 */
const WEIGHT = {
  title: 4,
  description: 2,
  ingredient: 3,
  compound: 2,
  tag: 1,
  similar: 3,
};

const UMLAUT_ALTERNATIVE: Record<string, string> = {
  ä: "(ä|a|ae)",
  ö: "(ö|o|oe)",
  ü: "(ü|u|ue)",
  ß: "(ß|ss)",
};
const UMLAUT_OF: Record<string, string> = { a: "ä", o: "ö", u: "ü" };

/**
 * One word as a case-insensitive pattern for the title and the description.
 * The two spellings of an umlaut meet, so "Plätzchen" and "Plaetzchen" find
 * the same recipes. One plural ending may be missing, so "Torten" also finds
 * "Torte", "Nüsse" finds "Nuss" and "Kekse" finds "Keks".
 */
function searchPattern(word: string): string {
  const lower = word.trim().toLowerCase();
  const stem = searchStem(word);
  const plural = stem !== lower;
  const source = stem;
  let body = "";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";
    // "ae", "oe" and "ue" may be the typed form of an umlaut.
    if (next === "e" && UMLAUT_OF[char]) {
      body += `(${UMLAUT_OF[char]}|${char}e|${char})`;
      index += 1;
      continue;
    }
    if (UMLAUT_ALTERNATIVE[char]) {
      body += UMLAUT_ALTERNATIVE[char];
      continue;
    }
    body += /\s/.test(char) ? "\\s+" : escapeRegex(char);
  }
  return plural ? `${body}(?:en|es|e|n)?` : body;
}

/**
 * Compile the AI filter DSL to parameterized SQL. The model never writes SQL.
 * Unknown persons and tags are validation errors, not empty lists.
 */
export function compileFilter(dsl: FilterDsl, ctx: FilterContext, startAt = 1): CompiledFilter {
  const params: unknown[] = [];
  const p = (value: unknown): string => {
    params.push(value);
    return `$${startAt + params.length - 1}`;
  };

  const knownTags = new Set(ctx.knownTags.map((t) => t.toLowerCase()));
  for (const tag of [...dsl.tagsAll, ...dsl.tagsAny]) {
    if (!knownTags.has(tag.toLowerCase())) {
      throw new FilterValidationError(`unknown_tag:${tag}`);
    }
  }
  const resolvePerson = (token: string): string => {
    const key = token === "ich" || token === "me" ? "me" : token;
    const lower = key.toLowerCase();
    const direct = ctx.persons[key] ?? ctx.persons[lower];
    if (direct) {
      if (direct !== ctx.viewerId && !ctx.friendIds.includes(direct)) {
        throw new FilterValidationError(`unknown_person:${token}`);
      }
      return direct;
    }
    throw new FilterValidationError(`unknown_person:${token}`);
  };

  const tagCond = (tag: string): string =>
    `exists (select 1 from recipe_tags rt join tags t on t.id = rt.tag_id where rt.recipe_id = r.id and lower(t.slug) = lower(${p(tag)}))`;

  // The SQL function and this file must build the same key: folded, single
  // spaced, short plural ending removed. See migration 0012.
  const foodKey = (column: string): string => `ingredient_key(${column})`;
  const foodMatch = (food: string, compound: boolean): string => {
    const key = ingredientKey(food);
    // A word of four letters or more may sit inside a compound noun
    // ("Zwiebel" in "Frühlingszwiebel") or wear a plural ending ("Nüsse").
    if (compound && key.length >= 4) {
      const like = `${foodKey("ri.name")} like ${p(`%${key}%`)}`;
      const without = COMPOUND_WITHOUT_THE_FOOD[key];
      // A compound that only names the food is no avoidance.
      return without ? `(${like} and ${foodKey("ri.name")} <> all(${p(without)}::text[]))` : like;
    }
    if (key.length >= 5) return `${foodKey("ri.name")} like ${p(`%${key}%`)}`;
    // A short word stays exact: "Ei" must not find "Eis".
    return `${foodKey("ri.name")} ~ ${p(ingredientPattern(key))}`;
  };
  /** A condition and what it earns: the WHERE clause and the rank share. */
  type Scored = { sql: string; max: number };
  type FoodParts = { cond: string; score: Scored };
  const foodCache = new Map<string, FoodParts>();
  /**
   * A food is looked for in the ingredient lines. The tag list stays free of
   * it. The same builder also says how strong the hit is: a line that is the
   * food itself beats a line that only holds it in a compound ("Zwiebel" in
   * "Frühlingszwiebel"). The cache keeps one copy of the parameters.
   */
  const foodParts = (food: string): FoodParts => {
    const cached = foodCache.get(food);
    if (cached) return cached;
    const match = foodMatch(food, false);
    const parts: FoodParts = {
      cond: `exists (select 1 from recipe_ingredients ri where ri.recipe_id = r.id and ${match})`,
      score: {
        sql: `coalesce((select max(case when ${foodKey("ri.name")} = ${p(ingredientKey(food))} then ${WEIGHT.ingredient} else ${WEIGHT.compound} end) from recipe_ingredients ri where ri.recipe_id = r.id and ${match}), 0)`,
        max: WEIGHT.ingredient,
      },
    };
    foodCache.set(food, parts);
    return parts;
  };
  // An avoidance may match a compound: "ohne Nüsse" must also drop Nussbutter.
  const ingredientExcludeCond = (food: string): string =>
    `not exists (select 1 from recipe_ingredients ri where ri.recipe_id = r.id and ${foodMatch(food, true)})`;
  type TextParts = { cond: string; score: Scored };
  const textCache = new Map<string, TextParts>();
  /**
   * Title and description only: the body of a long page must not match.
   * Same rule as the ingredients: a word of five letters or more may sit
   * inside a compound word, so "Plätzchen" finds "Schokoplätzchen" and
   * "Plätzchenkugeln". A shorter word stands alone between non-alphanumerics,
   * so "Reis" finds neither "Preis" nor "Reise" and "Ei" does not find "Eis".
   * A lookalike word ("Tortellini" for "Torte") is dropped per field, so the
   * long-word rule does not show a dish that only starts alike.
   * A title hit earns more than a description hit, so the same word ranks a
   * title match above a description match.
   */
  const textParts = (word: string): TextParts => {
    const cached = textCache.get(word);
    if (cached) return cached;
    const long = word.replace(/\s+/g, "").length >= 5;
    const body = long
      ? searchPattern(word)
      : `(^|[^[:alnum:]])${escapeRegex(word.trim()).replace(/\s+/g, "\\s+")}($|[^[:alnum:]])`;
    const blocks = long ? (LOOKALIKE[lookalikeKey(word)] ?? []) : [];
    const field = (column: string): string => {
      const hit = `${column} ~* ${p(body)}`;
      if (blocks.length === 0) return hit;
      return `(${hit} and ${column} !~* ${p(`(${blocks.map(escapeRegex).join("|")})`)})`;
    };
    const title = field("r.title");
    const description = field("r.description");
    const parts: TextParts = {
      cond: `(${title} or ${description})`,
      score: {
        sql: `greatest(case when ${title} then ${WEIGHT.title} else 0 end, case when ${description} then ${WEIGHT.description} else 0 end)`,
        max: WEIGHT.title,
      },
    };
    textCache.set(word, parts);
    return parts;
  };
  const tagOverlap = (target: string): string =>
    `exists (select 1 from recipe_tags rt join recipe_tags rt2 on rt2.tag_id = rt.tag_id where rt.recipe_id = r.id and rt2.recipe_id = ${p(target)}::uuid)`;
  const ingredientOverlap = (target: string): string =>
    `exists (select 1 from recipe_ingredients ri join recipe_ingredients ri2 on ${foodKey("ri2.name")} = ${foodKey("ri.name")} where ri.recipe_id = r.id and ri2.recipe_id = ${p(target)}::uuid)`;

  const where: string[] = ["r.deleted_at is null", "r.archived_at is null"];
  // One visibility rule for the whole app. Another owner's private recipe
  // stays out, even when the wish names its title.
  const viewer = p(ctx.viewerId);
  where.push(visibleRecipeSql("r", viewer));

  if (dsl.owner === "me") {
    where.push(`r.owner_id = ${viewer}`);
  } else if (dsl.owner === "friends") {
    where.push(`r.owner_id = any(${p(ctx.friendIds)}::uuid[])`);
  }
  if (dsl.favorites) {
    where.push(
      `exists (select 1 from recipe_favorites rf where rf.recipe_id = r.id and rf.user_id = ${viewer}::uuid)`,
    );
  }

  // Every positive condition also earns a share of the confidence, so the
  // page can put the most matching recipe first. A NOT earns nothing.
  const scored: Scored[] = [];

  for (const tag of dsl.tagsAll) {
    const cond = tagCond(tag);
    where.push(cond);
    scored.push({ sql: `case when ${cond} then ${WEIGHT.tag} else 0 end`, max: WEIGHT.tag });
  }
  const tagAnyCond =
    dsl.tagsAny.length > 0
      ? `exists (select 1 from recipe_tags rt join tags t on t.id = rt.tag_id where rt.recipe_id = r.id and lower(t.slug) = any(${p(dsl.tagsAny.map((t) => t.toLowerCase()))}::text[]))`
      : null;
  if (tagAnyCond) {
    where.push(tagAnyCond);
    scored.push({ sql: `case when ${tagAnyCond} then ${WEIGHT.tag} else 0 end`, max: WEIGHT.tag });
  }

  for (const rating of dsl.ratings) {
    const personId = resolvePerson(rating.person);
    where.push(`rating_chain(r.id, ${p(personId)}::uuid) >= ${p(rating.min)}`);
  }

  for (const person of dsl.cookedBy) {
    const personId = resolvePerson(person);
    where.push(
      `exists (select 1 from cook_events ce where ce.recipe_id = r.id and ce.user_id = ${p(personId)}::uuid)`,
    );
  }

  // "a recipe from Anna" is a recipe Anna wrote, not one she cooked.
  if (dsl.authors.length > 0) {
    const ids = dsl.authors.map(resolvePerson);
    where.push(`r.owner_id = any(${p(ids)}::uuid[])`);
  }

  for (const ingredient of dsl.ingredients) {
    const parts = foodParts(ingredient);
    where.push(parts.cond);
    scored.push(parts.score);
  }
  for (const ingredient of dsl.ingredientsExclude) {
    where.push(ingredientExcludeCond(ingredient));
  }
  for (const word of dsl.text) {
    const parts = textParts(word);
    where.push(parts.cond);
    scored.push(parts.score);
  }
  for (const tag of dsl.tagsNone) {
    if (!knownTags.has(tag.toLowerCase())) throw new FilterValidationError(`unknown_tag:${tag}`);
    where.push(`not ${tagCond(tag)}`);
  }
  for (const person of dsl.neverCookedBy) {
    const personId = resolvePerson(person);
    where.push(
      `not exists (select 1 from cook_events ce where ce.recipe_id = r.id and ce.user_id = ${p(personId)}::uuid)`,
    );
  }
  if (dsl.cookedBeforeDays !== null) {
    // Cooked at some point, and that point is at least this far back.
    where.push(
      `coalesce((select max(ce.cooked_at) from cook_events ce where ce.recipe_id = r.id and ce.user_id = ${viewer}::uuid), null) <= now() - make_interval(days => ${p(dsl.cookedBeforeDays)})`,
    );
  }
  if (dsl.maxMinutes !== null) {
    where.push(
      `(select coalesce(sum(rs.duration_s), 0) from recipe_steps rs where rs.recipe_id = r.id) between 1 and ${p(dsl.maxMinutes * 60)}`,
    );
  }
  if (dsl.similarTo) {
    const target = ctx.similarToId;
    if (!target) throw new FilterValidationError(`unknown_recipe:${dsl.similarTo}`);
    where.push(`r.id <> ${p(target)}`);
    where.push(`(${tagOverlap(target)} or ${ingredientOverlap(target)})`);
  }

  // The model builds its own tree of and, or and not. Leaves name one place.
  // A leaf also says what it earns. An AND adds what its children earn and
  // what they could earn. An OR earns what its matched branches earn, but only
  // the best branch counts as a full hit, so a tag match cannot compete with a
  // title match. A NOT earns nothing.
  let nodes = 0;
  type NodeParts = { where: string; score: Scored | null };
  const sumScores = (items: Scored[]): Scored | null => {
    if (items.length === 0) return null;
    return {
      sql: `(${items.map((item) => `(${item.sql})`).join(" + ")})`,
      max: items.reduce((total, item) => total + item.max, 0),
    };
  };
  const nodeParts = (node: FilterNode, depth: number): NodeParts => {
    nodes += 1;
    if (nodes > MAX_NODES) throw new FilterValidationError("filter_too_complex");
    if (depth > MAX_DEPTH) throw new FilterValidationError("filter_too_deep");
    if ("not" in node) return { where: `not ${nodeParts(node.not, depth + 1).where}`, score: null };
    if ("and" in node) {
      const children = node.and.map((child) => nodeParts(child, depth + 1));
      const live = children
        .map((child) => child.score)
        .filter((score): score is Scored => score !== null);
      return {
        where: `(${children.map((child) => child.where).join(" and ")})`,
        score: sumScores(live),
      };
    }
    if ("or" in node) {
      const children = node.or.map((child) => nodeParts(child, depth + 1));
      const live = children
        .map((child) => child.score)
        .filter((score): score is Scored => score !== null);
      const sum = sumScores(live);
      return {
        where: `(${children.map((child) => child.where).join(" or ")})`,
        score: sum ? { sql: sum.sql, max: Math.max(...live.map((item) => item.max)) } : null,
      };
    }
    if (node.tag) {
      if (!knownTags.has(node.tag.toLowerCase())) throw new FilterValidationError(`unknown_tag:${node.tag}`);
      const cond = tagCond(node.tag);
      return {
        where: cond,
        score: { sql: `case when ${cond} then ${WEIGHT.tag} else 0 end`, max: WEIGHT.tag },
      };
    }
    if (node.ingredient) {
      const parts = foodParts(node.ingredient);
      return { where: parts.cond, score: parts.score };
    }
    if (node.text) {
      const parts = textParts(node.text);
      return { where: parts.cond, score: parts.score };
    }
    throw new FilterValidationError("empty_leaf");
  };
  if (dsl.logic) {
    const parts = nodeParts(dsl.logic, 0);
    where.push(parts.where);
    if (parts.score) scored.push(parts.score);
  }

  // A similar wish ranks by how much the recipe shares with the named one.
  // Tags count by their fit (recipe_tags.weight), ingredients once each, and
  // the total is measured against the named recipe's own features. Repeating
  // one ingredient cannot reach 100 percent.
  let similarScore: string | null = null;
  if (dsl.similarTo && ctx.similarToId) {
    const target = p(ctx.similarToId);
    const sharedTags = `(select coalesce(sum(rt.weight * rt2.weight), 0) from recipe_tags rt join recipe_tags rt2 on rt2.tag_id = rt.tag_id where rt.recipe_id = r.id and rt2.recipe_id = ${target}::uuid)`;
    const sharedFoods = `(select count(distinct ${foodKey("ri.name")}) from recipe_ingredients ri join recipe_ingredients ri2 on ${foodKey("ri2.name")} = ${foodKey("ri.name")} where ri.recipe_id = r.id and ri2.recipe_id = ${target}::uuid)`;
    const targetWeight = `(3 * (select coalesce(sum(rt2.weight), 0) from recipe_tags rt2 where rt2.recipe_id = ${target}::uuid) + (select count(distinct ${foodKey("ri2.name")}) from recipe_ingredients ri2 where ri2.recipe_id = ${target}::uuid))`;
    similarScore = `least(1.0, (3 * ${sharedTags} + ${sharedFoods}) / greatest(1, ${targetWeight}))`;
  }

  // The viewer's own rating chain comes first; without one, the community
  // average with a prior of three votes at four stars.
  const community = `((coalesce((select sum(ra.stars) from ratings ra where ra.recipe_id = r.id), 0) + 12) / (coalesce((select count(*) from ratings ra where ra.recipe_id = r.id), 0) + 3))`;
  const ratingExpr = `coalesce(rating_chain(r.id, ${viewer}), ${community})`;
  // r.id ends every order: bulk imports share created_at, and a page that
  // asks for more must not see the same recipe twice.
  const plainSort =
    dsl.sort === "newest"
      ? "r.created_at desc, r.id desc"
      : dsl.sort === "title"
        ? "r.title asc, r.id asc"
        : `${ratingExpr} desc, r.created_at desc, r.id desc`;

  if (similarScore) scored.push({ sql: `${WEIGHT.similar} * ${similarScore}`, max: WEIGHT.similar });

  // The confidence of one row: what it earned over what a perfect match could
  // earn. 1.0 means every condition hit its strongest form. The wish sorts on
  // it, so the most matching recipe is the top result. The chosen sort stays
  // as the tie-break, and it is the only order when the wish has no word or
  // tag to match, such as "meine Rezepte".
  const scoredMax = scored.reduce((total, item) => total + item.max, 0);
  const earned = scored.length === 0 ? null : `(${scored.map((item) => `(${item.sql})`).join(" + ")})`;
  const confidenceSql =
    earned && scoredMax > 0 ? `least(1.0, ${earned} / ${scoredMax}.0)` : null;
  const sort = confidenceSql ? `${confidenceSql} desc, ${plainSort}` : plainSort;

  const whereSql = where.join(" and ");
  return {
    sql: `select r.* from recipes r where ${whereSql} order by ${sort}`,
    params,
    whereSql,
    orderBy: sort,
    scoreSql: similarScore,
    confidenceSql,
  };
}

export type FilterProblem = { code: string; message: string };

/** Checks that need the viewer's world: tags, persons, a recipe. */
export function validateFilter(dsl: FilterDsl, ctx: FilterContext): FilterProblem[] {
  const problems: FilterProblem[] = [];
  const knownTags = new Set(ctx.knownTags.map((tag) => tag.toLowerCase()));
  const knownPersons = new Set(Object.keys(ctx.persons).map((person) => person.toLowerCase()));

  const tag = (name: string) => {
    if (!knownTags.has(name.toLowerCase())) {
      problems.push({ code: "unknown_tag", message: `Der Tag "${name}" existiert nicht. Nimm einen Tag aus der Liste oder ein Blatt ingredient oder text.` });
    }
  };
  const person = (name: string) => {
    const key = name.toLowerCase();
    if (key !== "me" && key !== "ich" && !knownPersons.has(key)) {
      problems.push({ code: "unknown_person", message: `Die Person "${name}" ist nicht bekannt.` });
    }
  };

  for (const name of [...dsl.tagsAll, ...dsl.tagsAny, ...dsl.tagsNone]) tag(name);
  for (const rating of dsl.ratings) person(rating.person);
  for (const name of dsl.cookedBy) person(name);
  for (const name of dsl.neverCookedBy) person(name);
  for (const name of dsl.authors) person(name);
  if (dsl.similarTo && !ctx.similarToId) {
    problems.push({ code: "unknown_recipe", message: `Das Rezept "${dsl.similarTo}" wurde nicht gefunden.` });
  }

  let nodes = 0;
  const walk = (node: FilterNode, depth: number): void => {
    nodes += 1;
    if (nodes > MAX_NODES) {
      problems.push({ code: "filter_too_complex", message: `Der Filter hat zu viele Bedingungen (höchstens ${MAX_NODES}).` });
      return;
    }
    if (depth > MAX_DEPTH) {
      problems.push({ code: "filter_too_deep", message: `Der Filter ist zu tief verschachtelt (höchstens ${MAX_DEPTH} Ebenen).` });
      return;
    }
    if ("not" in node) return walk(node.not, depth + 1);
    if ("and" in node) {
      if (node.and.length === 0) problems.push({ code: "empty_node", message: "Ein und-Knoten ist leer." });
      node.and.forEach((child) => walk(child, depth + 1));
      return;
    }
    if ("or" in node) {
      if (node.or.length === 0) problems.push({ code: "empty_node", message: "Ein oder-Knoten ist leer." });
      node.or.forEach((child) => walk(child, depth + 1));
      return;
    }
    if (node.tag) tag(node.tag);
    if (!node.tag && !node.ingredient && !node.text) {
      problems.push({ code: "empty_leaf", message: "Ein Blatt nennt keinen Wert." });
    }
  };
  if (dsl.logic) walk(dsl.logic, 0);

  return problems;
}

/**
 * The last resort: drop every leaf the viewer's world does not know, and any
 * person that cannot be resolved, so one bad word cannot kill a good wish.
 * `dropped` collects a plain label per removed value, so the page can say it.
 */
export function pruneUnknown(dsl: FilterDsl, ctx: FilterContext, dropped?: string[]): FilterDsl {
  const knownTags = new Set(ctx.knownTags.map((tag) => tag.toLowerCase()));
  const note = (label: string) => {
    dropped?.push(label);
  };
  const prune = (node: FilterNode): FilterNode | null => {
    if ("not" in node) {
      const child = prune(node.not);
      // A not around nothing would match the whole library.
      return child ? { not: child } : null;
    }
    if ("and" in node) {
      const children = node.and.map(prune).filter((child): child is FilterNode => child !== null);
      if (children.length === 0) return null;
      return children.length === 1 ? (children[0] as FilterNode) : { and: children };
    }
    if ("or" in node) {
      const children = node.or.map(prune).filter((child): child is FilterNode => child !== null);
      if (children.length === 0) return null;
      return children.length === 1 ? (children[0] as FilterNode) : { or: children };
    }
    const clean: FilterNode = { ...node };
    if (clean.tag && !knownTags.has(clean.tag.toLowerCase())) {
      note(`Tag „${clean.tag}“`);
      delete clean.tag;
    }
    return clean.tag || clean.ingredient || clean.text ? clean : null;
  };
  const inTree = prune;
  const resolve = (name: string): boolean => {
    const key = name.toLowerCase();
    return key === "me" || key === "ich" || Object.keys(ctx.persons).some((person) => person.toLowerCase() === key);
  };
  const person = (name: string): boolean => {
    const ok = resolve(name);
    if (!ok) note(`Person „${name}“`);
    return ok;
  };
  const keepTags = (list: string[]): string[] =>
    list.filter((name) => {
      if (knownTags.has(name.toLowerCase())) return true;
      note(`Tag „${name}“`);
      return false;
    });
  const similarTo = ctx.similarToId ? dsl.similarTo : null;
  if (dsl.similarTo && !similarTo) note(`Rezept „${dsl.similarTo}“`);
  return {
    ...dsl,
    tagsAll: keepTags(dsl.tagsAll),
    tagsAny: keepTags(dsl.tagsAny),
    tagsNone: keepTags(dsl.tagsNone),
    ratings: dsl.ratings.filter((rating) => person(rating.person)),
    cookedBy: dsl.cookedBy.filter(person),
    neverCookedBy: dsl.neverCookedBy.filter(person),
    authors: dsl.authors.filter(person),
    similarTo,
    logic: dsl.logic ? inTree(dsl.logic) : null,
  };
}

export type RelaxVariant = { id: string; label: string; filter: FilterDsl };

/**
 * A single word the user typed is a search, not a tag lookup. The model
 * sometimes narrows it to the one tag of that name, and then a recipe that
 * carries the word only in its title stays out. Widen that answer to the tag
 * or the word, so a tagged recipe and a title-only recipe both come back.
 * Only a filter with no other condition is touched.
 */
export function widenWordTag(dsl: FilterDsl, wish: string): FilterDsl {
  const word = wish.trim();
  // One word is a word search; a longer wish keeps the model's reading.
  if (word.length < 3 || /\s/.test(word)) return dsl;
  const slug = slugifyTag(word);
  const matches = (value: string) => value.toLowerCase() === slug;
  const flat = [...dsl.tagsAll, ...dsl.tagsAny];
  const logicTag =
    dsl.logic && "tag" in dsl.logic && typeof dsl.logic.tag === "string" && matches(dsl.logic.tag)
      ? dsl.logic.tag
      : null;
  // The whole answer is one tag, either flat or as the only tree leaf.
  const tag =
    flat.length === 1 && matches(flat[0] ?? "") && dsl.logic === null
      ? (flat[0] ?? null)
      : flat.length === 0
        ? logicTag
        : null;
  if (!tag) return dsl;
  const onlyTheTag =
    dsl.tagsNone.length === 0 &&
    dsl.ratings.length === 0 &&
    dsl.cookedBy.length === 0 &&
    dsl.neverCookedBy.length === 0 &&
    dsl.authors.length === 0 &&
    dsl.ingredients.length === 0 &&
    dsl.ingredientsExclude.length === 0 &&
    dsl.text.length === 0 &&
    dsl.maxMinutes === null &&
    dsl.cookedBeforeDays === null &&
    dsl.similarTo === null &&
    !dsl.favorites &&
    (dsl.logic === null || logicTag !== null) &&
    dsl.owner === "all";
  if (!onlyTheTag) return dsl;
  return { ...dsl, tagsAll: [], tagsAny: [], logic: { or: [{ tag }, { text: word }] } };
}

/**
 * The ways to widen a wish that found nothing: one condition less, each. The
 * route counts them and shows the ones that help, so a user sees which
 * condition blocks the result instead of guessing.
 */
export function relaxVariants(dsl: FilterDsl, max = 8): RelaxVariant[] {
  const out: RelaxVariant[] = [];
  const add = (id: string, label: string, filter: FilterDsl) => {
    if (out.length < max) out.push({ id, label, filter });
  };
  if (dsl.maxMinutes !== null) add("minutes", `Höchstens ${dsl.maxMinutes} Minuten`, { ...dsl, maxMinutes: null });
  for (const tag of dsl.tagsAll) {
    add(`tag:${tag}`, `Tag „${tag}“`, { ...dsl, tagsAll: dsl.tagsAll.filter((t) => t !== tag) });
  }
  for (const ingredient of dsl.ingredients) {
    add(`ingredient:${ingredient}`, `Zutat „${ingredient}“`, {
      ...dsl,
      ingredients: dsl.ingredients.filter((item) => item !== ingredient),
    });
  }
  for (const ingredient of dsl.ingredientsExclude) {
    add(`without:${ingredient}`, `ohne „${ingredient}“`, {
      ...dsl,
      ingredientsExclude: dsl.ingredientsExclude.filter((item) => item !== ingredient),
    });
  }
  for (const word of dsl.text) {
    add(`text:${word}`, `Wort „${word}“`, { ...dsl, text: dsl.text.filter((item) => item !== word) });
  }
  if (dsl.tagsAny.length > 0) add("tagsAny", `einer der Tags ${dsl.tagsAny.map((t) => `„${t}“`).join(", ")}`, { ...dsl, tagsAny: [] });
  for (const rating of dsl.ratings) {
    add(`rating:${rating.person}`, `Bewertung von ${rating.person} ab ${rating.min}`, {
      ...dsl,
      ratings: dsl.ratings.filter((item) => item !== rating),
    });
  }
  for (const person of dsl.neverCookedBy) {
    add(`never:${person}`, `noch nie gekocht von ${person}`, {
      ...dsl,
      neverCookedBy: dsl.neverCookedBy.filter((item) => item !== person),
    });
  }
  if (dsl.cookedBeforeDays !== null) add("cooked", `zuletzt gekocht vor ${dsl.cookedBeforeDays} Tagen`, { ...dsl, cookedBeforeDays: null });
  for (const author of dsl.authors) {
    add(`author:${author}`, `Rezept von ${author}`, { ...dsl, authors: dsl.authors.filter((item) => item !== author) });
  }
  if (dsl.logic) add("logic", "die verschachtelte Bedingung", { ...dsl, logic: null });
  if (dsl.owner !== "all") add("owner", dsl.owner === "me" ? "nur meine Rezepte" : "nur von Freunden", { ...dsl, owner: "all" });
  if (dsl.favorites) add("favorites", "nur Favoriten", { ...dsl, favorites: false });
  return out;
}

/** Fold one word the way the SQL side does: umlauts lose their dots, ß becomes s. */
export function foldFood(word: string): string {
  return word
    .trim()
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "s")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * The key the SQL function `ingredient_key` builds. Two lines that mean the
 * same food meet on one key: "Nüsse" and "Nuss", "Zwiebeln" and "Zwiebel".
 * The SQL side must stay identical: migration 0012.
 */
export function ingredientKey(word: string): string {
  const folded = foldFood(word);
  if (folded.length >= 6) return folded.replace(/(en|er|es|e|n|s)$/, "");
  if (folded.length >= 4) return folded.replace(/(en|er|es|e)$/, "");
  return folded;
}

/**
 * The pattern one short food word becomes: a whole word, so "Ei" cannot match
 * "Eis". A long word uses LIKE on the key and may sit inside a compound.
 */
export function ingredientPattern(word: string): string {
  const key = ingredientKey(word);
  if (!key) return "(?!)";
  return `(^|[^a-z0-9])${escapeRegex(key)}($|[^a-z0-9])`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Kept for the tests that compare a word with an ingredient line.
 */
export function ingredientStem(word: string): string {
  return foldFood(word);
}

/**
 * The model may only name persons the viewer can rate: self and friends. A
 * friend whose name matches the viewer or another friend gets a numbered
 * label, so the two do not collapse into one person.
 */
export function personTokens(viewer: { id: string; name: string }, friends: Array<{ id: string; name: string }>): Record<string, string> {
  const out: Record<string, string> = { me: viewer.id, ich: viewer.id, self: viewer.id };
  const take = (label: string, id: string) => {
    out[label] = id;
    out[label.toLowerCase()] = id;
  };
  take(viewer.name, viewer.id);
  const counts = new Map<string, number>();
  for (const friend of friends) counts.set(friend.name, (counts.get(friend.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const friend of friends) {
    // The viewer keeps their own name. A friend with that name gets a label.
    if (out[friend.name] === undefined && out[friend.name.toLowerCase()] === undefined && (counts.get(friend.name) ?? 0) === 1) {
      take(friend.name, friend.id);
      continue;
    }
    const index = (seen.get(friend.name) ?? 0) + 1;
    seen.set(friend.name, index);
    take(`${friend.name} (${index})`, friend.id);
  }
  return out;
}

/** The labels the model may use, one per person, in their own spelling. */
export function personLabels(persons: Record<string, string>): string[] {
  const self = persons["me"];
  const byId = new Map<string, string>();
  for (const [label, id] of Object.entries(persons)) {
    if (label === "me" || label === "ich" || label === "self" || id === self) continue;
    const kept = byId.get(id);
    // Prefer the spelling with capitals over its lowercase twin.
    if (!kept || (kept === kept.toLowerCase() && label !== label.toLowerCase())) byId.set(id, label);
  }
  return ["me", ...byId.values()];
}
