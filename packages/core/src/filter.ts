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
  const ingredientCond = (food: string): string =>
    `exists (select 1 from recipe_ingredients ri where ri.recipe_id = r.id and ri.name ilike ${p(`%${ingredientStem(food)}%`)})`;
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
    return "false";
  };
  if (dsl.logic) where.push(nodeSql(dsl.logic, 0));

  // A similar wish ranks by how much the recipe shares with the named one.
  const similarScore =
    dsl.similarTo && ctx.similarToId
      ? `((select count(*) from recipe_tags rt join recipe_tags rt2 on rt2.tag_id = rt.tag_id where rt.recipe_id = r.id and rt2.recipe_id = ${p(ctx.similarToId)}::uuid) * 3
          + (select count(*) from recipe_ingredients ri join recipe_ingredients ri2 on lower(ri2.name) = lower(ri.name) where ri.recipe_id = r.id and ri2.recipe_id = ${p(ctx.similarToId)}::uuid))`
      : null;
  const similarOrder = similarScore ? `${similarScore} desc` : null;

  const sort =
    similarOrder
      ? `${similarOrder}, ${dsl.sort === "newest" ? "r.created_at desc" : dsl.sort === "title" ? "r.title asc" : "coalesce((select avg(ra.stars) from ratings ra where ra.recipe_id = r.id), 0) desc"}`
      :
    dsl.sort === "newest"
      ? "r.created_at desc"
      : dsl.sort === "title"
        ? "r.title asc"
        : "coalesce((select avg(ra.stars) from ratings ra where ra.recipe_id = r.id), 0) desc, r.created_at desc";

  const whereSql = where.join(" and ");
  return {
    sql: `select r.* from recipes r where ${whereSql} order by ${sort}`,
    params,
    whereSql,
    orderBy: sort,
    scoreSql: similarOrder ? similarScore : null,
  };
}

/**
 * One food word as the ingredient list may spell it.
 * "peaches" and "Pfirsiche" must find "peach" and "Pfirsich".
 */
export function ingredientStem(word: string): string {
  const lower = word.trim().toLowerCase();
  return lower.length >= 5 ? lower.replace(/(en|er|es|e|n|s)$/, "") : lower;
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
