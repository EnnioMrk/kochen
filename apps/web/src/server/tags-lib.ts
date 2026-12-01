import { slugifyTag } from "@rezeptor/core";
import type { postgres } from "@rezeptor/db";

type Tx = postgres.TransactionSql<Record<string, unknown>>;

/**
 * Tag reuse: a new tag appears only when no old tag fits.
 * Inside the same genus a loose similarity (0.45) reuses the row, because both
 * tags answer the same question, and so does one label that contains the other
 * ("gering" and "geringer aufwand"). Across genera only the same slug does.
 */
export async function resolveTag(
  tx: Tx,
  name: string,
  genus: string | null = null,
): Promise<{ id: string; slug: string; label: string; genus: string | null }> {
  const slug = slugifyTag(name);
  if (!slug) throw new Error("empty_tag");
  const label = name.trim();
  const existing = await tx<{ id: string; slug: string; label: string; genus: string | null }[]>`
    select id, slug, label, genus from tags
    where (slug = ${slug} and (${genus}::text is null or genus = ${genus} or genus is null))
       or (${genus}::text is not null and genus = ${genus} and similarity(label, ${label}) > 0.45)
       or (${genus}::text is not null and genus = ${genus} and least(length(label), length(${label})) >= 5
           and (label ilike ${"%" + label + "%"} or ${label} ilike '%' || label || '%'))
       or similarity(label, ${label}) > 0.85
    order by (slug = ${slug}) desc, (genus = ${genus}) desc nulls last, similarity(label, ${label}) desc
    limit 1
  `;
  const found = existing[0];
  if (found) {
    // An old tag without a genus joins the genus that now names it.
    if (found.genus === null && genus !== null) {
      await tx`update tags set genus = ${genus} where id = ${found.id} and genus is null`;
      return { ...found, genus };
    }
    return found;
  }
  const created = await tx<{ id: string; slug: string; label: string; genus: string | null }[]>`
    insert into tags (slug, label, genus) values (${slug}, ${name.trim()}, ${genus})
    on conflict (slug) do update set label = tags.label
    returning id, slug, label, genus
  `;
  const tag = created[0];
  if (!tag) throw new Error("tag_insert_failed");
  return tag;
}

export async function attachTags(
  tx: Tx,
  recipeId: string,
  names: string[],
  userId: string,
  weights: Record<string, number> = {},
  genera: Record<string, string> = {},
): Promise<void> {
  const unique = [...new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean))].slice(0, 30);
  for (const name of unique) {
    const genus = genera[name] ?? null;
    const tag = await resolveTag(tx, name, genus);
    const given = weights[name] ?? weights[tag.slug] ?? weights[tag.label] ?? 1;
    const weight = Math.min(1, Math.max(0, Number.isFinite(given) ? given : 1));
    await tx`
      insert into recipe_tags (recipe_id, tag_id, confirmed_by, weight)
      values (${recipeId}, ${tag.id}, ${userId}, ${weight})
      on conflict (recipe_id, tag_id) do update set weight = greatest(recipe_tags.weight, excluded.weight)
    `;
  }
}

export async function attachCategories(tx: Tx, recipeId: string, ids: string[], userId: string): Promise<void> {
  if (ids.length === 0) return;
  const rows = await tx<{ id: string }[]>`
    select id from categories where id = any(${ids}::uuid[]) and owner_id = ${userId}
  `;
  for (const row of rows) {
    await tx`
      insert into recipe_categories (recipe_id, category_id)
      values (${recipeId}, ${row.id}) on conflict do nothing
    `;
  }
}
