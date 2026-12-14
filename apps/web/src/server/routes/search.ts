import { Hono } from "hono";
import {
  FilterDsl,
  RefineInput,
  SearchInput,
  type SearchResult,
} from "@rezeptor/contracts";
import {
  compileFilter,
  FilterValidationError,
  personLabels,
  personTokens,
  pruneUnknown,
  relaxVariants,
  validateFilter,
  visibleRecipeSql,
  widenWordTag,
  type FilterContext,
} from "@rezeptor/core";
import { db } from "@rezeptor/db";
import { requireUser } from "../auth";
import { aiCall, rateLimit } from "../ai";
import { ApiError, invalid, ok } from "../errors";
import { friendIdsOf, mapFlat, recipeSelectWith, toSummaries, type FlatRecipe } from "../repo";
import type { AppEnv } from "../types";
import { body } from "../validate";
import { abortable, SingleFlight } from "../single-flight";
import { searchQueue } from "../queue";
import {
  ensureFreshCache,
  readResult,
  readWish,
  readWorld,
  writeResult,
  writeWish,
  writeWorld,
  type ParsedWish,
} from "../search-cache";

export const search = new Hono<AppEnv>();
search.use("*", requireUser);

const PAGE_SIZE = 24;
/** A wish too heavy for a page still answers. The count guards the pool. */
const RELAX_LIMIT = 4;

/**
 * One search per user at a time. A second search for the same user means the
 * first page is gone (a reload), so the first search stops.
 */
const running = new SingleFlight();

type ViewerWorld = {
  viewer: { id: string; name: string };
  friends: string[];
  persons: Record<string, string>;
  personNames: string[];
  knownTags: string[];
  ingredientNames: string[];
};

/**
 * Everything the model and the compiler need about one viewer. One round of
 * parallel queries instead of four sequential ones, and the ingredient words
 * come from the library, so the model does not invent food.
 */
async function loadWorld(user: { id: string; name: string }): Promise<ViewerWorld> {
  const cached = readWorld<ViewerWorld>(user.id);
  if (cached) return cached;
  const sql = db();
  const friends = await friendIdsOf(user.id);
  const [friendRows, tagRows, ingredientRows] = await Promise.all([
    friends.length > 0
      ? sql<{ id: string; name: string }[]>`
          select id, name from users where id = any(${friends}::uuid[]) and deleted_at is null
        `
      : Promise.resolve([] as { id: string; name: string }[]),
    sql<{ slug: string }[]>`select slug from tags`,
    sql.unsafe<{ name: string }[]>(
      `select min(ri.name) as name
         from recipe_ingredients ri join recipes r on r.id = ri.recipe_id
        where r.deleted_at is null and r.archived_at is null
          and ${visibleRecipeSql("r", "$1", "$2")}
        group by ingredient_key(ri.name)
        order by count(*) desc, name
        limit 150`,
      [user.id, friends],
    ),
  ]);

  const persons = personTokens(user, friendRows);
  const world: ViewerWorld = {
    viewer: user,
    friends,
    persons,
    personNames: personLabels(persons),
    knownTags: tagRows.map((tag) => tag.slug),
    ingredientNames: ingredientRows.map((row) => row.name),
  };
  writeWorld(user.id, world);
  return world;
}

function filterContext(world: ViewerWorld, similarToId: string | null): FilterContext {
  return {
    viewerId: world.viewer.id,
    friendIds: world.friends,
    persons: world.persons,
    knownTags: world.knownTags,
    similarToId,
  };
}

/**
 * "so wie Omas Kuchen" names a title, not an id. Resolve it to a recipe the
 * viewer may see, with the same visibility rule as the compiler. A stranger's
 * friends-only recipe must not open here, or its title and features leak.
 */
async function resolveSimilar(
  world: ViewerWorld,
  title: string | null,
  memo?: Map<string, string | null>,
): Promise<string | null> {
  if (!title) return null;
  const key = title.trim().toLowerCase();
  if (memo?.has(key)) return memo.get(key) ?? null;
  const sql = db();
  const pattern = `%${title.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await sql.unsafe<{ id: string }[]>(
    `select r.id
       from recipes r
      where r.deleted_at is null and r.archived_at is null
        and ${visibleRecipeSql("r", "$1", "$2")}
        and r.title ilike $3
      order by (lower(r.title) = lower($4)) desc, similarity(r.title, $4) desc, length(r.title)
      limit 1`,
    [world.viewer.id, world.friends, pattern, title],
  );
  const id = rows[0]?.id ?? null;
  memo?.set(key, id);
  return id;
}

type Answer = {
  filter: FilterDsl;
  problems: Array<{ code: string; message: string }>;
  repairs: number;
  parsed: boolean;
};

/** One model answer, parsed and checked against the viewer's world. */
async function ask(
  world: ViewerWorld,
  wish: string,
  problems: string[],
  signal: AbortSignal,
): Promise<unknown> {
  return searchQueue.run(() =>
    abortable(
      aiCall(
        (provider) =>
          provider.parseFilter({
            query: wish,
            persons: world.personNames,
            tags: world.knownTags,
            ingredients: world.ingredientNames,
            problems,
          }),
        "search",
      ),
      signal,
    ),
  );
}

/**
 * Ask, check, and let the model repair its own answer. Two repairs at most,
 * then the unknown parts are dropped so the wish still runs. The problems go
 * to the model as their own block, so a long wish does not crowd them out.
 */
async function parseWish(world: ViewerWorld, wish: string, signal: AbortSignal): Promise<Answer> {
  const memo = new Map<string, string | null>();
  const check = async (raw: unknown): Promise<Answer> => {
    const parsed = FilterDsl.safeParse(raw);
    if (!parsed.success) {
      return {
        filter: FilterDsl.parse({}),
        problems: parsed.error.issues.slice(0, 5).map((issue) => ({
          code: "schema",
          message: `${issue.path.join(".") || "Filter"}: ${issue.message}`,
        })),
        repairs: 0,
        parsed: false,
      };
    }
    const similarToId = await resolveSimilar(world, parsed.data.similarTo, memo);
    return {
      filter: widenWordTag(parsed.data, wish),
      problems: validateFilter(parsed.data, filterContext(world, similarToId)),
      repairs: 0,
      parsed: true,
    };
  };

  let answer = await check(await ask(world, wish, [], signal));
  let repairs = 0;
  while (repairs < 2 && answer.problems.length > 0) {
    repairs += 1;
    answer = await check(await ask(world, wish, answer.problems.map((problem) => problem.message), signal));
  }
  return { ...answer, repairs };
}

type Row = FlatRecipe & { similarity?: number; confidence?: number; total?: number };

/**
 * Compile the filter, run it, and read the page back. The count comes from the
 * same query, so "48 Treffer" and the next page agree.
 */
async function runFilter(
  world: ViewerWorld,
  filter: FilterDsl,
  similarToId: string | null,
  offset: number,
): Promise<{ rows: Row[]; total: number; filter: FilterDsl; dropped: string[] }> {
  const ctx = filterContext(world, similarToId);
  let clean = filter;
  let dropped: string[] = [];
  let compiled;
  try {
    compiled = compileFilter(clean, ctx);
  } catch (error) {
    if (!(error instanceof FilterValidationError)) throw error;
    // Last resort: drop the unknown leaves and keep the rest of the wish.
    dropped = [];
    clean = pruneUnknown(clean, ctx, dropped);
    const again = await resolveSimilar(world, clean.similarTo);
    try {
      compiled = compileFilter(clean, filterContext(world, again));
    } catch (boom) {
      if (boom instanceof FilterValidationError) {
        throw invalid("Der Wunsch lässt sich nicht als Filter lesen. Formuliere ihn einfacher.");
      }
      throw boom;
    }
  }

  const sql = db();
  // int8 arrives as a string from the driver. A page count is an int.
  const extra = [
    compiled.scoreSql ? `${compiled.scoreSql} as similarity` : "",
    compiled.confidenceSql ? `${compiled.confidenceSql} as confidence` : "",
    "(count(*) over())::int as total",
  ]
    .filter(Boolean)
    .join(", ");
  const select = recipeSelectWith(extra, true);
  const params: unknown[] = [...compiled.params, PAGE_SIZE, offset];
  const text = `${select} where ${compiled.whereSql} order by ${compiled.orderBy} limit $${params.length - 1} offset $${params.length}`;
  try {
    const rows = await sql.begin(async (tx) => {
      await tx`set local statement_timeout = '5000ms'`;
      return tx.unsafe<Row[]>(text, params as never);
    });
    const total = rows[0]?.total ?? (offset > 0 ? await countRows(compiled) : 0);
    return { rows, total, filter: clean, dropped };
  } catch (error) {
    // 57014 is the timeout. A wish too heavy to run is a limit, not a crash.
    if ((error as { code?: string }).code === "57014") {
      throw invalid("Der Wunsch ist zu aufwändig. Formuliere ihn enger.");
    }
    throw error;
  }
}

async function countRows(compiled: ReturnType<typeof compileFilter>): Promise<number> {
  const sql = db();
  const rows = await sql.unsafe<{ count: number }[]>(
    `select count(*)::int as count from recipes r where ${compiled.whereSql}`,
    compiled.params as never,
  );
  return rows[0]?.count ?? 0;
}

/** The tags and ingredients a result shares with the named recipe. */
async function sharedFeatures(targetId: string, ids: string[]): Promise<Record<string, string[]>> {
  if (ids.length === 0) return {};
  const sql = db();
  const rows = await sql.unsafe<{ recipeId: string; label: string }[]>(
    `select rt.recipe_id as "recipeId", min(t.label) as label
       from recipe_tags rt
       join tags t on t.id = rt.tag_id
       join recipe_tags other on other.tag_id = rt.tag_id and other.recipe_id = $1::uuid
      where rt.recipe_id = any($2::uuid[])
      group by rt.recipe_id, rt.tag_id
     union all
     select ri.recipe_id as "recipeId", min(ri.name) as label
       from recipe_ingredients ri
       join recipe_ingredients other
         on ingredient_key(other.name) = ingredient_key(ri.name) and other.recipe_id = $1::uuid
      where ri.recipe_id = any($2::uuid[])
      group by ri.recipe_id, ingredient_key(ri.name)`,
    [targetId, ids],
  );
  const shared: Record<string, string[]> = {};
  for (const row of rows) {
    const list = shared[row.recipeId] ?? [];
    if (list.length < 3) list.push(row.label);
    shared[row.recipeId] = list;
  }
  return shared;
}

/** The ways to widen a wish that found nothing, with the count each would give. */
async function widen(world: ViewerWorld, filter: FilterDsl, similarToId: string | null) {
  const variants = relaxVariants(filter, 4);
  if (variants.length === 0) return [];
  const ctx = filterContext(world, similarToId);
  const counted = await Promise.all(
    variants.map(async (variant) => {
      try {
        const compiled = compileFilter(variant.filter, ctx);
        const count = await countRows(compiled);
        return { id: variant.id, label: variant.label, count };
      } catch {
        return null;
      }
    }),
  );
  return counted
    .filter((item): item is { id: string; label: string; count: number } => item !== null && item.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, RELAX_LIMIT);
}

/** The notes a result carries: what the model or the pruner had to leave out. */
async function notesFor(
  world: ViewerWorld,
  filter: FilterDsl,
  similarToId: string | null,
  problems: Array<{ message: string }>,
  dropped: string[],
): Promise<string[]> {
  const notes: string[] = [];
  if (problems.length > 0) {
    const words = [...new Set(problems.map((problem) => problem.message.replace(/\.$/, "")))].slice(0, 3);
    notes.push(`Nicht übernommen: ${words.join("; ")}`);
  }
  if (dropped.length > 0) {
    const words = [...new Set(dropped)].slice(0, 3);
    notes.push(`Nicht übernommen: ${words.join("; ")}`);
  }
  // A wish with a time limit hides every recipe without measured step times.
  // Count only the recipes the rest of the wish would have matched.
  if (filter.maxMinutes !== null) {
    try {
      const compiled = compileFilter({ ...filter, maxMinutes: null }, filterContext(world, similarToId));
      const sql = db();
      const rows = await sql.unsafe<{ count: number }[]>(
        `select count(*)::int as count from recipes r
          where ${compiled.whereSql}
            and (select coalesce(sum(rs.duration_s), 0) from recipe_steps rs where rs.recipe_id = r.id) = 0`,
        compiled.params as never,
      );
      const count = rows[0]?.count ?? 0;
      if (count > 0) {
        notes.push(
          `${count} ${count === 1 ? "Rezept hat" : "Rezepte haben"} keine Zeitangabe und fehlt${count === 1 ? "" : "en"} deshalb.`,
        );
      }
    } catch {
      // The note is a courtesy. A filter the compiler cannot read twice still
      // answered above.
    }
  }
  return notes.slice(0, 6);
}

/** One line per search in the database: a week of these is a test set. */
async function record(event: {
  userId: string;
  wish: string;
  filter: FilterDsl;
  recipes: number;
  total: number;
  repairs: number;
  relaxed: number;
  latencyMs: number;
  cached: boolean;
  refined: boolean;
}): Promise<void> {
  try {
    const sql = db();
    await sql.unsafe(
      `insert into search_events (user_id, wish, filter, recipes, total, repairs, relaxed, latency_ms, cached, refined)
       values ($1::uuid, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10)`,
      [
        event.userId,
        event.wish.slice(0, 500),
        JSON.stringify(event.filter),
        event.recipes,
        event.total,
        event.repairs,
        event.relaxed,
        Math.round(event.latencyMs),
        event.cached,
        event.refined,
      ],
    );
  } catch (error) {
    // A log line must never break a search.
    console.error(JSON.stringify({ at: "search_event_failed", message: String(error) }));
  }
}

async function build(
  world: ViewerWorld,
  filter: FilterDsl,
  similarToId: string | null,
  offset: number,
  problems: Array<{ message: string }>,
): Promise<SearchResult> {
  // The notes of a page say what this wish had to leave out, so they belong to
  // the wish, not to the filter it pruned to. Two different wishes can prune
  // to one filter. Skip the cache both ways for a request that carries
  // problems, and never store a page that has notes.
  const cacheable = problems.length === 0;
  if (cacheable) {
    const cached = readResult<SearchResult>(world.viewer.id, filter, offset);
    if (cached) return cached;
  }

  const { rows, total, filter: clean, dropped } = await runFilter(world, filter, similarToId, offset);
  // Pruning can drop the named recipe, so resolve the title again when the
  // filter changed.
  const similarId =
    clean.similarTo === filter.similarTo ? similarToId : await resolveSimilar(world, clean.similarTo);
  const recipes = await toSummaries(rows.map(mapFlat), world.viewer.id);
  const similarity = Object.fromEntries(
    rows
      .filter((row) => row.similarity !== undefined && row.similarity !== null)
      .map((row) => [row.id, Number(row.similarity)]),
  );
  // How well each row matches the wish, so the page can say it and a reader
  // can see why a result sits where it does.
  const confidence = Object.fromEntries(
    rows
      .filter((row) => row.confidence !== undefined && row.confidence !== null)
      .map((row) => [row.id, Number(row.confidence)]),
  );
  const shared =
    clean.similarTo && similarId ? await sharedFeatures(similarId, rows.map((row) => row.id)) : {};
  const notes = await notesFor(world, clean, similarId, problems, dropped);
  const relax = total === 0 ? await widen(world, clean, similarId) : [];
  const result: SearchResult = {
    filter: clean,
    recipes,
    similarity,
    confidence,
    shared,
    notes,
    total,
    offset,
    hasMore: offset + recipes.length < total,
    relax,
  };
  if (cacheable && notes.length === 0) writeResult(world.viewer.id, clean, offset, result);
  return result;
}

search.post("/", async (c) => {
  const user = c.get("user");
  const input = await body(c, SearchInput);

  const controller = running.start(user.id);
  const { signal } = controller;
  // A closed tab must not leave a model call running.
  c.req.raw.signal.addEventListener("abort", () => controller.abort(), { once: true });

  const started = performance.now();
  try {
    await ensureFreshCache();
    const wish = input.query;
    // The whole page is already known: no world, no model, no query.
    const cachedWish = readWish(user.id, wish) as ParsedWish | undefined;
    if (cachedWish) {
      const ready = readResult<SearchResult>(user.id, cachedWish.filter, input.offset);
      if (ready) return ok(c, ready);
    }

    const world = await loadWorld(user);

    let answer: Answer;
    let cached = false;
    if (cachedWish) {
      const filter = cachedWish.filter as FilterDsl;
      const similarToId = await resolveSimilar(world, filter.similarTo);
      const problems = validateFilter(filter, filterContext(world, similarToId));
      answer = { filter, problems, repairs: cachedWish.repairs, parsed: true };
      cached = true;
      // The world changed under the cache: ask again instead of showing a
      // filter that no longer fits the viewer.
      if (problems.length > 0) {
        // A model call counts against the hour, a cached wish does not.
        rateLimit(`search:${user.id}`, 30);
        answer = await parseWish(world, wish, signal);
        cached = false;
      }
    } else {
      rateLimit(`search:${user.id}`, 30);
      answer = await parseWish(world, wish, signal);
    }

    if (!answer.parsed) throw invalid("Die Suche konnte den Wunsch nicht lesen.");
    writeWish(user.id, wish, {
      filter: answer.filter,
      problems: answer.problems,
      repairs: answer.repairs,
    });

    const similarToId = await resolveSimilar(world, answer.filter.similarTo);
    const result = await build(world, answer.filter, similarToId, input.offset, answer.problems);

    await record({
      userId: user.id,
      wish,
      filter: result.filter,
      recipes: result.recipes.length,
      total: result.total,
      repairs: answer.repairs,
      relaxed: result.relax.length,
      latencyMs: performance.now() - started,
      cached,
      refined: false,
    });

    return ok(c, result);
  } catch (error) {
    if (signal.aborted) {
      throw new ApiError("conflict", 409, "Eine neue Suche hat diese Anfrage ersetzt.");
    }
    throw error;
  } finally {
    running.finish(user.id, controller);
  }
});

/**
 * The same page from a filter, without the model. The editor on the result
 * page calls this when a chip loses a condition: cheap, exact, and the same
 * compiler the wish path uses.
 */
search.post("/refine", async (c) => {
  const user = c.get("user");
  const input = await body(c, RefineInput);
  rateLimit(`refine:${user.id}`, 240);

  try {
    await ensureFreshCache();
    const world = await loadWorld(user);
    const similarToId = await resolveSimilar(world, input.filter.similarTo);
    const problems = validateFilter(input.filter, filterContext(world, similarToId));
    let filter = input.filter;
    let dropped: string[] = [];
    if (problems.length > 0) {
      // A chip may name a tag the viewer no longer sees. Drop it and say so,
      // instead of failing a filter the user built by hand.
      dropped = problems.map((problem) => problem.message);
      filter = pruneUnknown(filter, filterContext(world, similarToId), dropped);
    }
    const result = await build(
      world,
      filter,
      await resolveSimilar(world, filter.similarTo),
      input.offset,
      dropped.map((message) => ({ message })),
    );
    await record({
      userId: user.id,
      wish: "",
      filter: result.filter,
      recipes: result.recipes.length,
      total: result.total,
      repairs: 0,
      relaxed: result.relax.length,
      latencyMs: 0,
      cached: false,
      refined: true,
    });
    return ok(c, result);
  } catch (error) {
    if (error instanceof FilterValidationError) throw invalid(error.message);
    throw error;
  }
});
