/**
 * Apply the tag rules to data that came in before the rules existed.
 *
 * The rules that can be checked without a model run here:
 *  - an ingredient is never a tag,
 *  - one recipe keeps a tag once,
 *  - at most 30 tags per recipe, the strongest fit wins,
 *  - one tag per question, with a second only for kitchen and occasion,
 *  - a tag without a genus is dropped: no theme can hold it, so it would sit
 *    in "Weitere" forever. The model names the genus again on the next import.
 *
 * The run is idempotent. Standalone: `bun run scripts/tags-migrate.ts` reports,
 * `--apply` writes.
 */
import { cleanTagEntries, normalizeTagName } from "../packages/core/src/index";
import { closeDb, db } from "../packages/db/src/index";

type TagLink = {
  recipeId: string;
  tagId: string;
  slug: string;
  label: string;
  genus: string | null;
  weight: string;
};

export type TagRuleResult = { links: number; recipes: number; removed: number };

export async function applyTagRules(options: { apply: boolean }): Promise<TagRuleResult> {
  const sql = db();
  const rows = await sql<(TagLink & { names: string[] })[]>`
    select rt.recipe_id as "recipeId", rt.tag_id as "tagId", t.slug, t.label, t.genus, rt.weight,
           coalesce(array_agg(distinct i.name) filter (where i.name is not null), '{}') as names
    from recipe_tags rt
    join tags t on t.id = rt.tag_id
    left join recipe_ingredients i on i.recipe_id = rt.recipe_id
    group by rt.recipe_id, rt.tag_id, t.slug, t.label, t.genus, rt.weight
    order by rt.recipe_id, rt.weight desc, t.slug
  `;

  const byRecipe = new Map<string, Array<TagLink & { names: string[] }>>();
  for (const row of rows) {
    const list = byRecipe.get(row.recipeId) ?? [];
    list.push(row);
    byRecipe.set(row.recipeId, list);
  }

  let removed = 0;
  for (const [recipeId, links] of byRecipe) {
    const kept = new Set(
      cleanTagEntries(
        links.map((link) => ({ name: link.label, genus: link.genus, confidence: Number(link.weight) })),
        links[0]?.names ?? [],
      ).map((tag) => normalizeTagName(tag.name)),
    );
    const drop = links.filter((link) => !kept.has(normalizeTagName(link.label)));
    if (drop.length === 0) continue;
    removed += drop.length;
    console.log(
      `recipe ${recipeId}: drop ${drop.map((link) => link.slug).join(", ")}`,
    );
    if (!options.apply) continue;
    await sql`
      delete from recipe_tags
      where recipe_id = ${recipeId} and tag_id = any(${drop.map((link) => link.tagId)}::uuid[])
    `;
  }

  // A tag no recipe carries any more is dead weight in the search box.
  if (options.apply) {
    await sql`delete from tags t where not exists (select 1 from recipe_tags rt where rt.tag_id = t.id)`;
  }

  return { links: rows.length, recipes: byRecipe.size, removed };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const result = await applyTagRules({ apply });
  console.log(
    `${apply ? "applied" : "dry run"}: ${result.removed} of ${result.links} tag links removed on ${result.recipes} recipes`,
  );
  if (!apply) console.log("run again with --apply to write");
  await closeDb();
}

if (import.meta.main) {
  main().catch(async (error) => {
    console.error(error);
    await closeDb().catch(() => {});
    process.exit(1);
  });
}
