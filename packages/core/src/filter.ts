import type { FilterDsl, FilterNode } from "@rezeptor/contracts";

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
  knownCategories: string[];
  /** The recipe the wish called similar, already resolved by the caller. */
  similarToId?: string | null;
  /** Its own feature weight, so the similarity score lands between 0 and 1. */
  similarityScale?: number | null;
};

export type CompiledFilter = {
  sql: string;
  params: unknown[];
  whereSql: string;
  orderBy: string;
  /** The similarity score, when the wish named a recipe to compare with. */
  scoreSql: string | null;
};

/**
 * Compile the AI filter DSL to parameterized SQL. The model never writes SQL.
 * Unknown persons, tags and categories are validation errors, not empty lists.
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
  const knownCategories = new Set(ctx.knownCategories.map((c) => c.toLowerCase()));
  for (const category of dsl.categories) {
    if (!knownCategories.has(category.toLowerCase())) {
      throw new FilterValidationError(`unknown_category:${category}`);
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
  const categoryCond = (category: string): string =>
    `exists (select 1 from recipe_categories rc join categories c on c.id = rc.category_id where rc.recipe_id = r.id and lower(c.name) = lower(${p(category)}))`;
  // A word, not a fragment: "Ei" must not find "Eis", and "Nuss" must find
  // "Nüsse". Both sides fold umlauts, and a long word may wear a plural ending.
  const ingredientCond = (food: string): string =>
    `exists (select 1 from recipe_ingredients ri where ri.recipe_id = r.id
       and translate(lower(ri.name), 'äöüß', 'aous') ~ ${p(ingredientPattern(food))})`;
  // Title and description only: the body of a long page must not match.
  const textCond = (word: string): string =>
    `(r.title ilike ${p(`%${word}%`)} or coalesce(r.description, '') ilike ${p(`%${word}%`)})`;
  const tagOverlap = (target: string): string =>
    `exists (select 1 from recipe_tags rt join recipe_tags rt2 on rt2.tag_id = rt.tag_id where rt.recipe_id = r.id and rt2.recipe_id = ${p(target)}::uuid)`;
  const ingredientOverlap = (target: string): string =>
    `exists (select 1 from recipe_ingredients ri join recipe_ingredients ri2 on lower(ri2.name) = lower(ri.name) where ri.recipe_id = r.id and ri2.recipe_id = ${p(target)}::uuid)`;

  const where: string[] = ["r.deleted_at is null", "r.archived_at is null"];
  const viewer = p(ctx.viewerId);
  where.push(`(r.visibility <> 'private' or r.owner_id = ${viewer})`);

  if (dsl.owner === "me") {
    where.push(`r.owner_id = ${p(ctx.viewerId)}`);
  } else if (dsl.owner === "friends") {
    if (ctx.friendIds.length === 0) {
      where.push("false");
    } else {
      where.push(`r.owner_id = any(${p(ctx.friendIds)}::uuid[])`);
    }
  } else {
    // All visible recipes: own, friends, and public-to-members recipes.
    const friends = ctx.friendIds.length > 0
      ? `r.owner_id = any(${p(ctx.friendIds)}::uuid[])`
      : "false";
    where.push(`(r.owner_id = ${p(ctx.viewerId)} or ${friends} or r.visibility = 'members')`);
  }

  for (const tag of dsl.tagsAll) {
    where.push(tagCond(tag));
  }
  if (dsl.tagsAny.length > 0) {
    where.push(
      `exists (select 1 from recipe_tags rt join tags t on t.id = rt.tag_id where rt.recipe_id = r.id and lower(t.slug) = any(${p(dsl.tagsAny.map((t) => t.toLowerCase()))}::text[]))`,
    );
  }
  if (dsl.categories.length > 0) {
    where.push(
      `exists (select 1 from recipe_categories rc join categories c on c.id = rc.category_id where rc.recipe_id = r.id and lower(c.name) = any(${p(dsl.categories.map((c) => c.toLowerCase()))}::text[]))`,
    );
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

  // A food is looked for in the ingredient lines. The tag list stays free of it.
  for (const ingredient of dsl.ingredients) {
    where.push(ingredientCond(ingredient));
  }
  for (const ingredient of dsl.ingredientsExclude) {
    where.push(`not ${ingredientCond(ingredient)}`);
  }
  for (const word of dsl.text) {
    where.push(textCond(word));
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
    const viewerAgain = p(ctx.viewerId);
    where.push(
      `coalesce((select max(ce.cooked_at) from cook_events ce where ce.recipe_id = r.id and ce.user_id = ${viewerAgain}::uuid), null) <= now() - make_interval(days => ${p(dsl.cookedBeforeDays)})`,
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
  let nodes = 0;
  const nodeSql = (node: FilterNode, depth: number): string => {
    nodes += 1;
    if (nodes > MAX_NODES) throw new FilterValidationError("filter_too_complex");
    if (depth > MAX_DEPTH) throw new FilterValidationError("filter_too_deep");
    if ("not" in node) return `not ${nodeSql(node.not, depth + 1)}`;
    if ("and" in node) return `(${node.and.map((child) => nodeSql(child, depth + 1)).join(" and ")})`;
    if ("or" in node) return `(${node.or.map((child) => nodeSql(child, depth + 1)).join(" or ")})`;
    if (node.tag) {
      if (!knownTags.has(node.tag.toLowerCase())) throw new FilterValidationError(`unknown_tag:${node.tag}`);
      return tagCond(node.tag);
    }
    if (node.category) {
      if (!knownCategories.has(node.category.toLowerCase())) {
        throw new FilterValidationError(`unknown_category:${node.category}`);
      }
      return categoryCond(node.category);
    }
    if (node.ingredient) return ingredientCond(node.ingredient);
    if (node.text) return textCond(node.text);
    throw new FilterValidationError("empty_leaf");
  };
  if (dsl.logic) where.push(nodeSql(dsl.logic, 0));

  // A similar wish ranks by how much the recipe shares with the named one.
  // The score is the share of the named recipe's features this one repeats:
  // shared tags (weight 3) plus shared ingredients, divided by its own total.
  const similarScale = Math.max(1, ctx.similarityScale ?? 1);
  const similarScore =
    dsl.similarTo && ctx.similarToId
      ? `least(1.0, ((select count(*) from recipe_tags rt join recipe_tags rt2 on rt2.tag_id = rt.tag_id where rt.recipe_id = r.id and rt2.recipe_id = ${p(ctx.similarToId)}::uuid) * 3
          + (select count(*) from recipe_ingredients ri join recipe_ingredients ri2 on lower(ri2.name) = lower(ri.name) where ri.recipe_id = r.id and ri2.recipe_id = ${p(ctx.similarToId)}::uuid))::numeric / ${p(similarScale)}::numeric)`
      : null;
  const similarOrder = similarScore ? `${similarScore} desc` : null;

  const sort =
    similarOrder
      ? `${similarOrder}, ${dsl.sort === "newest" ? "r.created_at desc" : dsl.sort === "title" ? "r.title asc, r.created_at desc" : `((coalesce((select sum(ra.stars) from ratings ra where ra.recipe_id = r.id), 0) + 12) / (coalesce((select count(*) from ratings ra where ra.recipe_id = r.id), 0) + 3)) desc, r.created_at desc`}`
      :
    dsl.sort === "newest"
      ? "r.created_at desc"
      : dsl.sort === "title"
        ? "r.title asc, r.created_at desc"
        : // A prior of 3 votes at 4 stars: one 5-star does not beat twenty 4.8s.
          `((coalesce((select sum(ra.stars) from ratings ra where ra.recipe_id = r.id), 0) + 12)
             / (coalesce((select count(*) from ratings ra where ra.recipe_id = r.id), 0) + 3)) desc, r.created_at desc`;

  const whereSql = where.join(" and ");
  return {
    sql: `select r.* from recipes r where ${whereSql} order by ${sort}`,
    params,
    whereSql,
    orderBy: sort,
    scoreSql: similarOrder ? similarScore : null,
  };
}

export type FilterProblem = { code: string; message: string };

/** Checks that need the viewer's world: tags, categories, persons, a recipe. */
export function validateFilter(dsl: FilterDsl, ctx: FilterContext): FilterProblem[] {
  const problems: FilterProblem[] = [];
  const knownTags = new Set(ctx.knownTags.map((tag) => tag.toLowerCase()));
  const knownCategories = new Set(ctx.knownCategories.map((category) => category.toLowerCase()));
  const knownPersons = new Set(Object.keys(ctx.persons).map((person) => person.toLowerCase()));

  const tag = (name: string) => {
    if (!knownTags.has(name.toLowerCase())) {
      problems.push({ code: "unknown_tag", message: `Der Tag "${name}" existiert nicht. Nimm einen Tag aus der Liste oder ein Blatt ingredient oder text.` });
    }
  };
  const category = (name: string) => {
    if (!knownCategories.has(name.toLowerCase())) {
      problems.push({ code: "unknown_category", message: `Die Kategorie "${name}" existiert nicht.` });
    }
  };
  const person = (name: string) => {
    const key = name.toLowerCase();
    if (key !== "me" && key !== "ich" && !knownPersons.has(key)) {
      problems.push({ code: "unknown_person", message: `Die Person "${name}" ist nicht bekannt.` });
    }
  };

  for (const name of [...dsl.tagsAll, ...dsl.tagsAny, ...dsl.tagsNone]) tag(name);
  for (const name of dsl.categories) category(name);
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
    if (node.category) category(node.category);
    if (!node.tag && !node.category && !node.ingredient && !node.text) {
      problems.push({ code: "empty_leaf", message: "Ein Blatt nennt keinen Wert." });
    }
  };
  if (dsl.logic) walk(dsl.logic, 0);

  return problems;
}

/**
 * The last resort: drop every leaf the viewer's world does not know, and any
 * person that cannot be resolved, so one bad word cannot kill a good wish.
 */
export function pruneUnknown(dsl: FilterDsl, ctx: FilterContext): FilterDsl {
  const knownTags = new Set(ctx.knownTags.map((tag) => tag.toLowerCase()));
  const knownCategories = new Set(ctx.knownCategories.map((category) => category.toLowerCase()));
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
    if (clean.tag && !knownTags.has(clean.tag.toLowerCase())) delete clean.tag;
    if (clean.category && !knownCategories.has(clean.category.toLowerCase())) delete clean.category;
    return clean.tag || clean.category || clean.ingredient || clean.text ? clean : null;
  };
  const inTree = prune;
  const resolve = (name: string): boolean => {
    const key = name.toLowerCase();
    return key === "me" || key === "ich" || Object.keys(ctx.persons).some((person) => person.toLowerCase() === key);
  };
  return {
    ...dsl,
    tagsAll: dsl.tagsAll.filter((name) => knownTags.has(name.toLowerCase())),
    tagsAny: dsl.tagsAny.filter((name) => knownTags.has(name.toLowerCase())),
    tagsNone: dsl.tagsNone.filter((name) => knownTags.has(name.toLowerCase())),
    categories: dsl.categories.filter((name) => knownCategories.has(name.toLowerCase())),
    ratings: dsl.ratings.filter((rating) => resolve(rating.person)),
    cookedBy: dsl.cookedBy.filter(resolve),
    neverCookedBy: dsl.neverCookedBy.filter(resolve),
    authors: dsl.authors.filter(resolve),
    similarTo: ctx.similarToId ? dsl.similarTo : null,
    logic: dsl.logic ? inTree(dsl.logic) : null,
  };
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
 * The pattern one food word becomes: at a word start, with a short plural
 * ending allowed after a word of four letters or more. "Ei" stays "ei" and
 * cannot match "Eis"; "Nuss" matches "Nüsse" (folded to "nusse").
 */
export function ingredientPattern(word: string): string {
  const folded = foldFood(word);
  if (!folded) return "(?!)";
  const escaped = folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = escaped.length >= 4 ? `${escaped}(e|en|er|es|se|sen|n|s)?` : escaped;
  return `(^|[^a-z0-9])${body}($|[^a-z0-9])`;
}

/** Kept for the tests that compare a word with an ingredient line. */
export function ingredientStem(word: string): string {
  return foldFood(word);
}

/** The model may only name persons the viewer can rate: self and friends. */
export function personTokens(viewer: { id: string; name: string }, friends: Array<{ id: string; name: string }>): Record<string, string> {
  const out: Record<string, string> = { me: viewer.id, ich: viewer.id, self: viewer.id };
  for (const friend of friends) {
    out[friend.id] = friend.id;
    out[friend.name] = friend.id;
    out[friend.name.toLowerCase()] = friend.id;
  }
  return out;
}
