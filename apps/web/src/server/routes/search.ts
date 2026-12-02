import { Hono } from "hono";
import { FilterDsl, SearchInput } from "@rezeptor/contracts";
import { compileFilter, FilterValidationError, personTokens } from "@rezeptor/core";
import { db } from "@rezeptor/db";
import { requireUser } from "../auth";
import { aiCall, rateLimit } from "../ai";
import { ApiError, invalid, ok } from "../errors";
import { friendIdsOf, mapFlat, recipeSelectWith, toSummaries, type FlatRecipe } from "../repo";
import type { AppEnv } from "../types";
import { body } from "../validate";
import { abortable, SingleFlight } from "../single-flight";

export const search = new Hono<AppEnv>();
search.use("*", requireUser);

/**
 * One search per user at a time. A second search for the same user means the
 * first page is gone (a reload), so the first search stops.
 */
const running = new SingleFlight();

search.post("/", async (c) => {
  const user = c.get("user");
  const input = await body(c, SearchInput);
  rateLimit(`search:${user.id}`, 30);

  const controller = running.start(user.id);
  const { signal } = controller;
  // A closed tab must not leave a model call running.
  c.req.raw.signal.addEventListener("abort", () => controller.abort(), { once: true });

  try {
    const sql = db();
    const friends = await friendIdsOf(user.id);
    const friendRows = friends.length > 0
      ? await sql<{ id: string; name: string }[]>`
          select id, name from users where id = any(${friends}::uuid[]) and deleted_at is null
        `
      : [];
    const tagRows = await sql<{ slug: string }[]>`select slug from tags`;
    const categoryRows = await sql<{ name: string }[]>`
      select distinct c.name from categories c
      where c.owner_id = ${user.id}
         or c.owner_id = any(${friends}::uuid[])
      order by c.name
    `;

    const persons = {
      ...personTokens({ id: user.id, name: user.name }, friendRows),
    };

    const knownTags = tagRows.map((tag) => tag.slug);
    const knownCategories = categoryRows.map((category) => category.name);
    const personNames = ["me", ...friendRows.map((friend) => friend.name)];

    const ask = async (query: string): Promise<{ filter: FilterDsl; compiled: ReturnType<typeof compileFilter> }> => {
      const parsed = await abortable(
        aiCall((provider) => provider.parseFilter({ query, persons: personNames, tags: knownTags, categories: knownCategories })),
        signal,
      );
      // The model may answer with keys outside the schema; validate again here.
      const filter = FilterDsl.parse(parsed);

      // "so wie Omas Kuchen" names a title, not an id. Resolve it to a recipe
      // the viewer may see, so the compiler can compare tags and ingredients.
      let similarToId: string | null = null;
      if (filter.similarTo) {
        const similar = await sql<{ id: string }[]>`
          select id from recipes
          where deleted_at is null and archived_at is null
            and (visibility <> 'private' or owner_id = ${user.id})
            and title ilike ${`%${filter.similarTo}%`}
          order by length(title)
          limit 1
        `;
        similarToId = similar[0]?.id ?? null;
      }

      const compiled = compileFilter(filter, {
        viewerId: user.id,
        friendIds: friends,
        persons,
        knownTags,
        knownCategories,
        similarToId,
      });
      return { filter, compiled };
    };

    let answer;
    try {
      answer = await ask(input.query);
    } catch (error) {
      // A word that is not a tag or a person stops the search. Name it once and
      // let the model place the word where it belongs.
      if (!(error instanceof FilterValidationError) || !error.message.startsWith("unknown_")) throw error;
      answer = await ask(
        `${input.query}\n\nDeine letzte Antwort war ungültig: ${error.message}. Nutze nur vorhandene Tags, Kategorien und Personen.`,
      ).catch((again) => {
        if (again instanceof FilterValidationError) throw invalid(again.message);
        throw again;
      });
    }

    const { filter, compiled } = answer;

    const select = compiled.scoreSql
      ? recipeSelectWith(`${compiled.scoreSql} as similarity`)
      : recipeSelectWith("");
    const text = `${select} where ${compiled.whereSql} order by ${compiled.orderBy} limit 60`;
    const rows = await sql.unsafe<(FlatRecipe & { similarity?: number })[]>(text, compiled.params);
    const recipes = await toSummaries(rows.map(mapFlat), user.id);
    // The score tells the page how close a dish is to the named recipe.
    const similarity = Object.fromEntries(
      rows
        .filter((row) => row.similarity !== undefined && row.similarity !== null)
        .map((row) => [row.id, Number(row.similarity)]),
    );
    return ok(c, { filter, recipes, similarity });
  } catch (error) {
    if (signal.aborted) {
      throw new ApiError("conflict", 409, "Eine neue Suche hat diese Anfrage ersetzt.");
    }
    throw error;
  } finally {
    running.finish(user.id, controller);
  }
});
