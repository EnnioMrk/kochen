import { Hono } from "hono";
import { FilterDsl, SearchInput } from "@rezeptor/contracts";
import { compileFilter, FilterValidationError, personTokens, pruneUnknown, validateFilter } from "@rezeptor/core";
import { db } from "@rezeptor/db";
import { requireUser } from "../auth";
import { aiCall, rateLimit } from "../ai";
import { ApiError, invalid, ok } from "../errors";
import { friendIdsOf, mapFlat, recipeSelectWith, toSummaries, type FlatRecipe } from "../repo";
import type { AppEnv } from "../types";
import { body } from "../validate";
import { abortable, SingleFlight } from "../single-flight";
import { searchQueue } from "../queue";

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

    // "so wie Omas Kuchen" names a title, not an id. Resolve it to a recipe the
    // viewer may see, and measure how many features that recipe has.
    const resolveSimilar = async (title: string | null) => {
      if (!title) return { similarToId: null, similarityScale: null };
      const rows = await sql<{ id: string; scale: number }[]>`
        select r.id,
               ((select count(*)::int from recipe_tags where recipe_id = r.id) * 3
                 + (select count(*)::int from recipe_ingredients where recipe_id = r.id)) as scale
        from recipes r
        where r.deleted_at is null and r.archived_at is null
          and (r.visibility <> 'private' or r.owner_id = ${user.id})
          and r.title ilike ${`%${title}%`}
        order by length(r.title)
        limit 1
      `;
      return { similarToId: rows[0]?.id ?? null, similarityScale: rows[0]?.scale ?? null };
    };

    /** One model answer, parsed and checked against the viewer's world. */
    const ask = async (query: string): Promise<{ filter: FilterDsl; problems: Array<{ message: string }>; parsed: boolean }> => {
      const parsed = await searchQueue.run(() =>
        abortable(
          aiCall(
            (provider) =>
              provider.parseFilter({ query, persons: personNames, tags: knownTags, categories: knownCategories }),
            "search",
          ),
          signal,
        ),
      );
      const checked = FilterDsl.safeParse(parsed);
      if (!checked.success) {
        return {
          filter: FilterDsl.parse({}),
          problems: checked.error.issues.slice(0, 5).map((issue) => ({
            message: `${issue.path.join(".") || "Filter"}: ${issue.message}`,
          })),
          parsed: false,
        };
      }
      const filter = checked.data;
      const { similarToId, similarityScale } = await resolveSimilar(filter.similarTo);
      return {
        filter,
        problems: validateFilter(filter, {
          viewerId: user.id,
          friendIds: friends,
          persons,
          knownTags,
          knownCategories,
          similarToId,
          similarityScale,
        }),
        parsed: true,
      };
    };

    // Ask, check, and let the model repair its own answer. Two repairs at
    // most, then the unknown parts are dropped so the wish still runs.
    let query = input.query;
    let answer = await ask(query);
    let repairsUsed = 0;
    for (let round = 0; round < 2 && answer.problems.length > 0; round += 1) {
      repairsUsed = round + 1;
      const list = answer.problems.map((problem) => `- ${problem.message}`).join("\n");
      query = `${input.query}\n\nDeine letzte Antwort war ungültig:\n${list}\nAntworte erneut und nutze nur Werte aus den Listen.`;
      answer = await ask(query);
    }

    if (!answer.parsed) throw invalid("Die Suche konnte den Wunsch nicht lesen.");

    let filter = answer.filter;
    let { similarToId, similarityScale } = await resolveSimilar(filter.similarTo);
    let compiled;
    try {
      compiled = compileFilter(filter, {
        viewerId: user.id,
        friendIds: friends,
        persons,
        knownTags,
        knownCategories,
        similarToId,
        similarityScale,
      });
    } catch (error) {
      if (!(error instanceof FilterValidationError)) throw error;
      // Last resort: drop the unknown leaves and keep the rest of the wish.
      filter = pruneUnknown(filter, {
        viewerId: user.id,
        friendIds: friends,
        persons,
        knownTags,
        knownCategories,
        similarToId,
        similarityScale,
      });
      ({ similarToId, similarityScale } = await resolveSimilar(filter.similarTo));
      try {
        compiled = compileFilter(filter, {
          viewerId: user.id,
          friendIds: friends,
          persons,
          knownTags,
          knownCategories,
          similarToId,
          similarityScale,
        });
      } catch (again) {
        if (again instanceof FilterValidationError) throw invalid(again.message);
        throw again;
      }
    }

    const select = recipeSelectWith(compiled.scoreSql ? `${compiled.scoreSql} as similarity` : "", true);
    const text = `${select} where ${compiled.whereSql} order by ${compiled.orderBy} limit 60`;
    // A heavy wish must not hold a database connection until the pool is empty.
    let rows: (FlatRecipe & { similarity?: number })[];
    try {
      rows = await sql.begin(async (tx) => {
        await tx`set local statement_timeout = '5000ms'`;
        return tx.unsafe<(FlatRecipe & { similarity?: number })[]>(text, compiled.params);
      });
    } catch (error) {
      // 57014 is the timeout. A wish too heavy to run is a limit, not a crash.
      if ((error as { code?: string }).code === "57014") {
        throw invalid("Der Wunsch ist zu aufwändig. Formuliere ihn bitte enger.");
      }
      throw error;
    }
    const recipes = await toSummaries(rows.map(mapFlat), user.id);
    // The score tells the page how close a dish is to the named recipe.
    const similarity = Object.fromEntries(
      rows
        .filter((row) => row.similarity !== undefined && row.similarity !== null)
        .map((row) => [row.id, Number(row.similarity)]),
    );
    // A wish with a time limit hides every recipe without measured step times.
    // Say so instead of letting the result look complete.
    const notes: string[] = [];
    // A value the model invented was dropped. Say which, or the result looks
    // like an exact answer to a wish it no longer matches.
    if (answer.problems.length > 0) {
      const words = [...new Set(answer.problems.map((problem) => problem.message.replace(/\.$/, "")))].slice(0, 3);
      notes.push(`Nicht übernommen: ${words.join("; ")}`);
    }
    if (filter.maxMinutes !== null) {
      const missing = await sql<{ count: number }[]>`
        select count(*)::int as count from recipes r
        where r.deleted_at is null and r.archived_at is null
          and (r.visibility <> 'private' or r.owner_id = ${user.id})
          and (select coalesce(sum(rs.duration_s), 0) from recipe_steps rs where rs.recipe_id = r.id) = 0
      `;
      const count = missing[0]?.count ?? 0;
      if (count > 0) {
        notes.push(`${count} ${count === 1 ? "Rezept hat" : "Rezepte haben"} keine Zeitangabe und fehlt${count === 1 ? "" : "en"} deshalb.`);
      }
    }

    // One line per search: the wish, the filter, what came back, how many
    // repairs it took. A week of these shows which wishes never land.
    console.log(
      JSON.stringify({
        at: "search",
        userId: user.id,
        wish: input.query.slice(0, 200),
        filter,
        recipes: recipes.length,
        repairs: repairsUsed,
        note: notes.length > 0,
      }),
    );

    return ok(c, { filter, recipes, similarity, notes });
  } catch (error) {
    if (signal.aborted) {
      throw new ApiError("conflict", 409, "Eine neue Suche hat diese Anfrage ersetzt.");
    }
    throw error;
  } finally {
    running.finish(user.id, controller);
  }
});
