/**
 * Replace every recipe tag with tags from the current rules.
 *
 * One run, deliberately: the old links go first, then the model names the tags
 * again, and each tag carries a genus and a fit. Nothing here runs on boot.
 *
 *   bun run scripts/tags-retag.ts            report only, no model call
 *   bun run scripts/tags-retag.ts --apply    delete all links, tag every recipe
 */
import { createProvider } from "../packages/ai/src/index";
import { attachTags } from "../apps/web/src/server/tags-lib";
import { closeDb, db } from "../packages/db/src/index";

type RecipeLine = { id: string; ownerId: string; title: string; description: string | null };

/** A slow model call is worth one more try; a recipe without tags is not. */
async function attempt<T>(run: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown = null;
  for (let index = 0; index < tries; index += 1) {
    try {
      return await run();
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const sql = db();

  const recipes = await sql<RecipeLine[]>`
    select id, owner_id as "ownerId", title, description
    from recipes
    where deleted_at is null
    order by created_at
  `;

  if (!apply) {
    console.log(`${recipes.length} recipes would lose their tags and get new ones`);
    await closeDb();
    return;
  }

  // The old set goes as a whole, so no old ingredient tag survives and every
  // new tag starts from a clean vocabulary.
  const links = await sql`delete from recipe_tags`;
  const orphans = await sql`delete from tags t where not exists (select 1 from recipe_tags rt where rt.tag_id = t.id)`;
  console.log(`removed ${links.count} old links and ${orphans.count} orphan tags`);

  const provider = createProvider();
  let tagged = 0;
  let failed = 0;

  for (const recipe of recipes) {
    const [ingredients, steps, categories] = await Promise.all([
      sql<{ position: number; amount: string | null; unit: string | null; name: string; note: string | null }[]>`
        select position, amount, unit_key as unit, name, note
        from recipe_ingredients where recipe_id = ${recipe.id} order by position
      `,
      sql<{ position: number; text: string; durationS: number | null }[]>`
        select position, text, duration_s as "durationS"
        from recipe_steps where recipe_id = ${recipe.id} order by position
      `,
      sql<{ name: string }[]>`
        select c.name from recipe_categories rc join categories c on c.id = rc.category_id
        where rc.recipe_id = ${recipe.id} order by c.name
      `,
    ]);
    if (ingredients.length === 0 && steps.length === 0) {
      console.log(`skip ${recipe.title}: no content`);
      continue;
    }

    try {
      const result = await attempt(() =>
        provider.suggestTags({
          recipe: {
          title: recipe.title,
          description: recipe.description,
          ingredients: ingredients.map((item) => ({
            position: item.position,
            amount: item.amount === null ? null : Number(item.amount),
            unit: item.unit as never,
            name: item.name,
            note: item.note,
          })),
          steps: steps.map((step) => ({
            position: step.position,
            text: step.text,
            durationS: step.durationS,
          })),
        },
          existingTags: [],
          categories: categories.map((category) => category.name),
        }),
      );

      const names = [...result.existing, ...result.newTags.map((tag) => tag.name)];
      const weights = Object.fromEntries(result.newTags.map((tag) => [tag.name.toLowerCase(), tag.confidence]));
      const genera = Object.fromEntries(
        result.newTags.filter((tag) => tag.genus).map((tag) => [tag.name.toLowerCase(), tag.genus as string]),
      );
      console.log(
        `${recipe.title}: ${result.newTags
          .map((tag) => `${tag.name} (${tag.genus ?? "-"} ${tag.confidence.toFixed(2)})`)
          .join(", ")}${result.existing.length > 0 ? ` | kept: ${result.existing.join(", ")}` : ""}`,
      );
      if (names.length === 0) continue;

      await sql.begin(async (tx) => {
        await attachTags(tx as never, recipe.id, names, recipe.ownerId, weights, genera);
      });
      tagged += 1;
    } catch (error) {
      failed += 1;
      console.log(`fail ${recipe.title}: ${String(error).slice(0, 200)}`);
    }
  }

  const summary = await sql<{ tags: number; withGenus: number; links: number }[]>`
    select (select count(*)::int from tags) as tags,
           (select count(*)::int from tags where genus is not null) as "withGenus",
           (select count(*)::int from recipe_tags) as links
  `;
  console.log(`tagged ${tagged} recipes, ${failed} failed`);
  console.log(`now: ${summary[0]?.tags ?? 0} tags, ${summary[0]?.withGenus ?? 0} with genus, ${summary[0]?.links ?? 0} links`);
  await closeDb();
}

main().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => {});
  process.exit(1);
});
