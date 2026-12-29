import { Hono, type Context } from "hono";
import { z } from "zod";
import { RecipeInput, ForkInput, CommentInput, Visibility, type Stars } from "@rezeptor/contracts";
import {
  assertRating,
  canRate,
  diffLines,
  INGREDIENT_DIFF_FIELDS,
  STEP_DIFF_FIELDS,
  openSecret,
  scaleAmount,
  sealSecret,
} from "@rezeptor/core";
import { db } from "@rezeptor/db";
import { requireUser, type LocalUser } from "../auth";
import { env } from "../env";
import { ApiError, conflict, forbidden, invalid, notFound, ok } from "../errors";
import { randomToken, sha256hex } from "../crypto";
import { notify } from "../notify";
import {
  RECIPE_SELECT,
  commentsFor,
  detailFor,
  friendIdsOf,
  mapFlat,
  requireRecipeRow,
  requireVisible,
  sharedDetail,
  accessForRecipe,
  toSummaries,
  type FlatRecipe,
} from "../repo";

import { attachTags } from "../tags-lib";
import { createRecipe, bakingText, writeLines } from "../recipe-write";
import { normalizeUploadedPhoto } from "../photo-normalize";
import { ensureVariants } from "../media-cards";
import { deleteObject, getObject, signedGet } from "../media";
import { mediaContentType } from "../media-local";
import { toImage } from "../serializers";
import { purgeExpiredRecipes, TRASH_RETENTION_DAYS } from "../trash";
import type { AppEnv } from "../types";
import { body, idParam, linkToken, query } from "../validate";
import { bumpSearchCache } from "../search-cache";

export const recipes = new Hono<AppEnv>();

/** Admins and owners can manage any recipe. Other members manage their own. */
function isAdminRole(role: string): boolean {
  return role === "admin" || role === "owner";
}

/* A share link can be opened after the link session is gone. That one read
   skips the member guard and lets GET /:id resolve the token itself. Every
   other route, and every request without a link token, still needs a member. */
recipes.use("*", async (c, next) => {
  const hasShareToken = Boolean(c.req.header("x-link-token") || c.req.query("link"));
  const isSharedRead =
    c.req.method === "GET" &&
    !c.req.header("authorization") &&
    hasShareToken &&
    /^\/api\/recipes\/[0-9a-f-]{36}\/?$/i.test(c.req.path);
  if (isSharedRead) {
    await next();
    return;
  }
  return requireUser(c, next);
});

const ListQuery = z.object({
  scope: z.enum(["mine", "friends", "all", "variations", "favorites"]).default("mine"),
  tags: z.string().optional(),
  archived: z.enum(["true", "false"]).default("false"),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().datetime().optional(),
});

const PatchInput = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(4000).nullable().optional(),
  servings: z.number().int().min(1).max(100).optional(),
  servingsMax: z.number().int().min(1).max(100).nullable().optional(),
  bakingTemperature: z.string().max(80).nullable().optional(),
  bakingTime: z.string().max(80).nullable().optional(),
  ingredients: z.array(RecipeInput.shape.ingredients.element).optional(),
  steps: z.array(RecipeInput.shape.steps.element).optional(),
  visibility: Visibility.optional(),
  tagNames: z.array(z.string().max(60)).max(30).optional(),
  tagWeights: z.record(z.number().min(0).max(1)).optional(),
  tagGenera: z.record(z.string().max(40)).optional(),
  sourceUrl: z.string().url().nullable().optional(),
  rawText: z.string().max(200_000).nullable().optional(),
  transcript: z.string().max(200_000).nullable().optional(),
  originalLang: z.string().max(16).nullable().optional(),
});

const ImageInput = z.object({
  key: z.string().min(1).max(500),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  /** "cover" replaces the current title picture. Extra photos stay "original". */
  kind: z.enum(["cover", "step", "original"]).default("original"),
});

const ImageOrderInput = z.object({
  /** Every image id of the recipe, first to last. */
  order: z.array(z.string().uuid()).max(100),
  /** The image that becomes the title picture. Null takes the first image. */
  coverId: z.string().uuid().nullable().optional(),
});

recipes.get("/", async (c) => {
  const user = c.get("user");
  void purgeExpiredRecipes().catch(() => undefined);
  const q = query(c, ListQuery);
  const sql = db();
  const friends = await friendIdsOf(user.id);
  const params: unknown[] = [];
  const p = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  const where: string[] = ["r.deleted_at is null"];
  where.push(q.archived === "true" ? "r.archived_at is not null" : "r.archived_at is null");

  if (q.scope === "mine") {
    where.push(`r.owner_id = ${p(user.id)}::uuid`);
  } else if (q.scope === "friends" || q.scope === "all") {
    // Entdecken holds friends' recipes only. A non-friend's non-private
    // recipe still opens from that person's profile or by its direct link.
    where.push(`r.owner_id = any(${p(friends)}::uuid[]) and r.visibility <> 'private'`);
  } else if (q.scope === "variations") {
    where.push(
      `r.parent_id is not null and (r.owner_id = ${p(user.id)}::uuid or (r.owner_id = any(${p(friends)}::uuid[]) and r.visibility <> 'private'))`,
    );
  } else if (q.scope === "favorites") {
    where.push(
      `exists (select 1 from recipe_favorites rf where rf.recipe_id = r.id and rf.user_id = ${p(user.id)}::uuid)`,
    );
    where.push(`(r.owner_id = ${p(user.id)}::uuid or r.visibility <> 'private')`);
  } else {
    where.push(`r.owner_id = any(${p(friends)}::uuid[]) and r.visibility <> 'private'`);
  }

  const tags = (q.tags ?? "").split(",").map((tag) => tag.trim()).filter(Boolean);
  for (const tag of tags) {
    where.push(
      `exists (select 1 from recipe_tags rt join tags t on t.id = rt.tag_id where rt.recipe_id = r.id and t.slug = ${p(tag)})`,
    );
  }
  // The cursor must follow the same column as the order, or a page repeats.
  if (q.before) where.push(`r.updated_at < ${p(q.before)}::timestamptz`);

  const text = `${RECIPE_SELECT} where ${where.join(" and ")} order by r.updated_at desc limit ${p(q.limit)}`;
  const rows = await sql.unsafe<FlatRecipe[]>(text, params);
  const summaries = await toSummaries(rows.map(mapFlat), user.id);
  return ok(c, { items: summaries });
});

recipes.post("/", async (c) => {
  const user = c.get("user");
  const input = await body(c, RecipeInput);
  const created = await createRecipe(user.id, input);
  const row = await requireRecipeRow(created);
  const access = { view: true, comment: true, edit: true, share: true };
  return ok(c, await detailFor(row, access, user.id), 201);
});

/** Deleted recipes of the viewer, newest first. The route must precede `/:id`. */
recipes.get("/trash", async (c) => {
  const user = c.get("user");
  void purgeExpiredRecipes().catch(() => undefined);
  const sql = db();
  const rows = isAdminRole(user.role)
    ? await sql.unsafe<FlatRecipe[]>(
        `${RECIPE_SELECT} where r.deleted_at is not null order by r.deleted_at desc`,
        [],
      )
    : await sql.unsafe<FlatRecipe[]>(
        `${RECIPE_SELECT} where r.owner_id = $1 and r.deleted_at is not null order by r.deleted_at desc`,
        [user.id],
      );
  const summaries = await toSummaries(rows.map(mapFlat), user.id);
  return ok(c, { items: summaries, retentionDays: TRASH_RETENTION_DAYS });
});

/** All favorite recipes of the viewer. The route must precede `/:id`. */
recipes.get("/favorites", async (c) => {
  const user = c.get("user");
  const sql = db();
  const rows = await sql.unsafe<FlatRecipe[]>(
    `${RECIPE_SELECT}
     where r.deleted_at is null and r.archived_at is null
       and (r.owner_id = $1::uuid or r.visibility <> 'private')
       and exists (
         select 1 from recipe_favorites rf
         where rf.recipe_id = r.id and rf.user_id = $1::uuid
       )
     order by r.updated_at desc
     limit 100`,
    [user.id],
  );
  const summaries = await toSummaries(rows.map(mapFlat), user.id);
  return ok(c, { items: summaries });
});

/** A small list for a picker: title, owner, servings and tags. No cover, no text. */
recipes.get("/picker", async (c) => {
  const user = c.get("user");
  const sql = db();
  const rows = await sql<
    {
      id: string;
      title: string;
      ownerName: string;
      servings: number;
      servingsMax: number | null;
      tags: string[];
    }[]
  >`
    select r.id, r.title, r.servings, r.servings_max as "servingsMax",
           u.name as "ownerName",
           coalesce((select array_agg(t.slug order by rt.weight desc, t.slug)
                     from recipe_tags rt join tags t on t.id = rt.tag_id
                     where rt.recipe_id = r.id), '{}') as tags
    from recipes r join users u on u.id = r.owner_id
    where r.deleted_at is null and r.archived_at is null
      and (r.owner_id = ${user.id} or r.visibility <> 'private')
    order by r.updated_at desc
    limit 100
  `;
  return ok(c, {
    items: rows.map((row) => ({ ...row, servings: Number(row.servings) })),
  });
});

recipes.get("/:id", async (c) => {
  const user = c.get("user") as LocalUser | undefined;
  const id = idParam(c);
  if (!user) {
    return ok(c, await sharedDetail(id, linkToken(c) || c.req.query("link") || null));
  }
  const { row, access } = await requireVisible(user.id, id, linkToken(c));
  return ok(c, await detailFor(row, access, user.id));
});

/** The long source text. The detail omits it; the reader opens the disclosure. */
recipes.get("/:id/source", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c), linkToken(c));
  return ok(c, { rawText: row.rawText, transcript: row.transcript });
});

recipes.patch("/:id", async (c) => {
  const user = c.get("user");
  const id = idParam(c);
  const { row, access } = await requireVisible(user.id, id);
  if (!access.edit) throw forbidden();
  const patch = await body(c, PatchInput);
  const nextServings = patch.servings ?? row.servings;
  let nextServingsMax = patch.servingsMax === undefined ? row.servingsMax : patch.servingsMax;
  if (patch.servingsMax != null && patch.servingsMax <= nextServings) {
    throw invalid([{ path: "servingsMax", message: "Die obere Portionszahl muss über der unteren liegen." }]);
  }
  // A lower bound that reaches the old upper bound drops the range.
  if (nextServingsMax !== null && nextServingsMax <= nextServings) nextServingsMax = null;
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`
      update recipes set
        title = coalesce(${patch.title ?? null}, title),
        description = ${patch.description === undefined ? row.description : patch.description},
        servings = ${nextServings},
        servings_max = ${nextServingsMax},
        baking_temperature = ${patch.bakingTemperature === undefined ? row.bakingTemperature : bakingText(patch.bakingTemperature)},
        baking_time = ${patch.bakingTime === undefined ? row.bakingTime : bakingText(patch.bakingTime)},
        visibility = coalesce(${patch.visibility ?? null}, visibility),
        source_url = ${patch.sourceUrl === undefined ? row.sourceUrl : patch.sourceUrl},
        raw_text = ${patch.rawText === undefined ? row.rawText : patch.rawText},
        transcript = ${patch.transcript === undefined ? row.transcript : patch.transcript},
        original_lang = ${patch.originalLang === undefined ? row.originalLang : patch.originalLang}
      where id = ${id}
    `;
    if (patch.ingredients || patch.steps) {
      const currentIngredients = patch.ingredients ?? [];
      const currentSteps = patch.steps ?? [];
      await writeLines(tx, id, currentIngredients, currentSteps);
    }
    if (patch.tagNames) {
      // Keep the fit and genus of a tag that stays on the recipe.
      const before = await tx<{ slug: string; weight: string }[]>`
        select t.slug, rt.weight from recipe_tags rt join tags t on t.id = rt.tag_id
        where rt.recipe_id = ${id}
      `;
      const weights = Object.fromEntries(before.map((tag) => [tag.slug, Number(tag.weight)]));
      await tx`delete from recipe_tags where recipe_id = ${id}`;
      await attachTags(tx as never, id, patch.tagNames, user.id, { ...weights, ...patch.tagWeights }, patch.tagGenera);
    }
  });
  bumpSearchCache();
  const fresh = await requireRecipeRow(id);
  return ok(c, await detailFor(fresh, access, user.id));
});

recipes.post("/:id/archive", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c));
  if (!access.edit) throw forbidden();
  const sql = db();
  await sql`update recipes set archived_at = now() where id = ${row.id}`;
  bumpSearchCache();
  const fresh = await requireRecipeRow(row.id);
  return ok(c, await detailFor(fresh, access, user.id));
});

recipes.post("/:id/restore", async (c) => {
  const user = c.get("user");
  const row = await requireRecipeRow(idParam(c));
  if (row.ownerId !== user.id && !isAdminRole(user.role)) throw forbidden();
  const sql = db();
  await sql`update recipes set archived_at = null, deleted_at = null where id = ${row.id}`;
  bumpSearchCache();
  const fresh = await requireRecipeRow(row.id);
  const access = await accessForRecipe(user.id, fresh);
  return ok(c, await detailFor(fresh, access, user.id));
});

recipes.delete("/:id", async (c) => {
  const user = c.get("user");
  const row = await requireRecipeRow(idParam(c));
  if (row.ownerId !== user.id && !isAdminRole(user.role)) throw forbidden();
  const sql = db();
  // Soft delete. Variations stay readable and show the deleted original marker.
  // The recipe stays in the trash for TRASH_RETENTION_DAYS.
  await sql`update recipes set deleted_at = now(), archived_at = now() where id = ${row.id}`;
  bumpSearchCache();
  return ok(c, { deleted: true });
});

recipes.post("/:id/images", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c));
  if (!access.edit) throw forbidden();
  const input = await body(c, ImageInput);
  const sql = db();
  // Every photo is downscaled to 1080p and stored as lossless WebP. The raw
  // upload goes away, so the recipe never links to a 50 MB camera file.
  const photo = await normalizeUploadedPhoto(input.key);
  const current = await sql<{ count: number; next: number }[]>`
    select count(*)::int as count, coalesce(max(position) + 1, 0)::int as next
    from images where recipe_id = ${row.id}
  `;
  const count = current[0]?.count ?? 0;
  // The first photo of a recipe is its cover. A later photo only replaces the
  // cover when the caller asks for it.
  const makeCover = input.kind === "cover" || count === 0;
  const inserted = await sql.begin(async (tx) => {
    if (makeCover) {
      await tx`update images set kind = 'original' where recipe_id = ${row.id} and kind = 'cover'`;
      await tx`update images set position = position + 1 where recipe_id = ${row.id}`;
    }
    const rows = await tx<
      { id: string; key: string; width: number | null; height: number | null; kind: string; position: number }[]
    >`
      insert into images (recipe_id, r2_key, width, height, kind, position)
      values (${row.id}, ${photo.key}, ${photo.width ?? input.width ?? null},
              ${photo.height ?? input.height ?? null}, ${makeCover ? "cover" : input.kind},
              ${makeCover ? 0 : current[0]?.next ?? 0})
      returning id, r2_key as key, width, height, kind, position
    `;
    const image = rows[0];
    if (!image) throw new Error("image_insert_failed");
    return image;
  });
  return ok(
    c,
    { image: toImage({ ...inserted, url: await signedGet(inserted.key) }) },
    201,
  );
});

/**
 * The full stored photo for the crop editor. Same-origin, so the browser
 * does not need CORS access to the object store for this read.
 */
recipes.get("/:id/images/:imageId/source", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const imageId = idParam(c, "imageId");
  const sql = db();
  const rows = await sql<{ key: string }[]>`
    select r2_key as key from images where id = ${imageId} and recipe_id = ${row.id}
  `;
  const image = rows[0];
  if (!image) throw notFound();
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(await getObject(image.key));
  } catch {
    throw notFound();
  }
  return c.body(bytes, 200, {
    "content-type": mediaContentType(image.key),
    "cache-control": "private, no-store",
  });
});

const ImageReplaceInput = z.object({
  key: z.string().min(1).max(500),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
});

/**
 * Replace the file of one stored photo after a new crop. The row keeps its id,
 * kind and position. The old source and its card and screen copies go away
 * after the row points at the new key.
 */
recipes.put("/:id/images/:imageId", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c));
  if (!access.edit) throw forbidden();
  const imageId = idParam(c, "imageId");
  const input = await body(c, ImageReplaceInput);
  const sql = db();
  const rows = await sql<{ key: string; cardKey: string | null; displayKey: string | null }[]>`
    select r2_key as key, card_key as "cardKey", display_key as "displayKey"
    from images where id = ${imageId} and recipe_id = ${row.id}
  `;
  const previous = rows[0];
  if (!previous) throw notFound();

  const photo = await normalizeUploadedPhoto(input.key);
  let cardKey: string | null = null;
  let displayKey: string | null = null;
  try {
    const made = await ensureVariants(photo.key, {});
    cardKey = made.cardKey ?? null;
    displayKey = made.displayKey ?? null;
  } catch {
    // The full photo still serves. The background backfill builds the copies later.
  }

  const updated = await sql<
    { id: string; key: string; width: number | null; height: number | null; kind: string; position: number }[]
  >`
    update images
    set r2_key = ${photo.key}, card_key = ${cardKey}, display_key = ${displayKey},
        width = ${photo.width ?? input.width ?? null}, height = ${photo.height ?? input.height ?? null}
    where id = ${imageId} and recipe_id = ${row.id}
    returning id, r2_key as key, width, height, kind, position
  `;
  const image = updated[0];
  if (!image) throw notFound();

  const stale = new Set([previous.key, previous.cardKey, previous.displayKey]);
  for (const key of stale) {
    if (key && key !== photo.key && key !== cardKey && key !== displayKey) {
      await deleteObject(key).catch(() => {});
    }
  }

  return ok(c, {
    image: toImage({
      ...image,
      url: await signedGet(image.key),
      ...(cardKey ? { thumbUrl: await signedGet(cardKey) } : {}),
    }),
  });
});

/** Reorder every image and choose the title picture in one call. */
recipes.patch("/:id/images", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c));
  if (!access.edit) throw forbidden();
  const input = await body(c, ImageOrderInput);
  const sql = db();
  const rows = await sql<{ id: string; kind: string }[]>`
    select id, kind from images where recipe_id = ${row.id}
  `;
  const owned = new Set(rows.map((image) => image.id));
  const unique = new Set(input.order);
  if (
    input.order.length !== owned.size ||
    unique.size !== input.order.length ||
    input.order.some((id) => !owned.has(id))
  ) {
    throw invalid("image_order_mismatch");
  }
  if (input.coverId && !owned.has(input.coverId)) throw invalid("image_cover_mismatch");
  const coverId = input.coverId === undefined ? undefined : (input.coverId ?? input.order[0] ?? null);
  await sql.begin(async (tx) => {
    for (const [index, id] of input.order.entries()) {
      await tx`update images set position = ${index} where id = ${id} and recipe_id = ${row.id}`;
    }
    if (coverId !== undefined) {
      await tx`update images set kind = 'original' where recipe_id = ${row.id} and kind = 'cover'`;
      if (coverId) {
        await tx`update images set kind = 'cover' where id = ${coverId} and recipe_id = ${row.id}`;
      }
    }
  });
  return ok(c, { updated: true, coverId: coverId ?? null });
});

recipes.delete("/:id/images/:imageId", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c));
  if (!access.edit) throw forbidden();
  const imageId = idParam(c, "imageId");
  const sql = db();
  const rows = await sql<{ key: string }[]>`
    select r2_key as key from images where id = ${imageId} and recipe_id = ${row.id}
  `;
  const image = rows[0];
  if (!image) throw notFound();
  await sql.begin(async (tx) => {
    await tx`delete from images where id = ${imageId} and recipe_id = ${row.id}`;
    await tx`
      with ordered as (
        select id, (row_number() over (order by position) - 1)::int as position
        from images where recipe_id = ${row.id}
      )
      update images i set position = ordered.position
      from ordered where i.id = ordered.id
    `;
    const covers = await tx<{ count: number }[]>`
      select count(*)::int as count from images
      where recipe_id = ${row.id} and kind = 'cover'
    `;
    if ((covers[0]?.count ?? 0) === 0) {
      await tx`
        update images set kind = 'cover'
        where id = (select id from images where recipe_id = ${row.id} order by position limit 1)
      `;
    }
  });
  await deleteObject(image.key).catch(() => {});
  return ok(c, { deleted: true });
});

/* --------------------------------------------------------------- favorites */

const setFavorite = async (c: Context<AppEnv>) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  await sql`
    insert into recipe_favorites (user_id, recipe_id)
    values (${user.id}, ${row.id})
    on conflict (user_id, recipe_id) do nothing
  `;
  bumpSearchCache();
  return ok(c, { favorited: true });
};

recipes.post("/:id/favorite", setFavorite);
recipes.put("/:id/favorite", setFavorite);

recipes.delete("/:id/favorite", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  await sql`
    delete from recipe_favorites
    where user_id = ${user.id} and recipe_id = ${row.id}
  `;
  bumpSearchCache();
  return ok(c, { favorited: false });
});

recipes.post("/:id/cook", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  await sql`insert into cook_events (user_id, recipe_id) values (${user.id}, ${row.id})`;
  bumpSearchCache();
  const status = await sql<{ count: number; lastCookedAt: Date | null }[]>`
    select count(*)::int as count, max(cooked_at) as "lastCookedAt"
    from cook_events where user_id = ${user.id} and recipe_id = ${row.id}
  `;
  return ok(c, {
    state: "cooked" as const,
    count: status[0]?.count ?? 1,
    lastCookedAt: status[0]?.lastCookedAt?.toISOString() ?? new Date().toISOString(),
  });
});

/* Take the mark back. A rating needs a cook, so the rating goes with it. */
recipes.delete("/:id/cook", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  await sql.begin(async (tx) => {
    await tx`delete from ratings where user_id = ${user.id} and recipe_id = ${row.id}`;
    await tx`delete from cook_events where user_id = ${user.id} and recipe_id = ${row.id}`;
  });
  bumpSearchCache();
  return ok(c, { state: "untested" as const, count: 0, lastCookedAt: null });
});

recipes.post("/:id/rating", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c));
  if (!access.view) throw forbidden();
  const input = await body(c, z.object({ stars: z.number() }));
  const sql = db();
  const cooked = await sql<{ count: number }[]>`
    select count(*)::int as count from cook_events
    where user_id = ${user.id} and recipe_id = ${row.id}
  `;
  const cookCount = cooked[0]?.count ?? 0;
  if (!canRate(cookCount)) {
    throw new ApiError("forbidden", 403, "Bewerten ist erst nach dem Kochen möglich.");
  }
  try {
    assertRating(cookCount, input.stars);
  } catch {
    throw invalid("invalid_stars");
  }
  await sql`
    insert into ratings (user_id, recipe_id, stars)
    values (${user.id}, ${row.id}, ${input.stars})
    on conflict (user_id, recipe_id)
    do update set stars = excluded.stars, updated_at = now()
  `;
  bumpSearchCache();
  const summary = await sql<{ avg: number | null; count: number }[]>`
    select avg(stars)::float8 as avg, count(*)::int as count from ratings where recipe_id = ${row.id}
  `;
  return ok(c, {
    myRating: input.stars as Stars,
    avgRating: summary[0]?.avg ?? null,
    ratingCount: summary[0]?.count ?? 0,
  });
});

recipes.post("/:id/fork", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const input = await body(c, ForkInput);
  const sql = db();
  const sourceIngredients = await sql<
    { amount: string | null; unitKey: string | null; name: string; note: string | null; lineageKey: string }[]
  >`
    select amount, unit_key as "unitKey", name, note, lineage_key as "lineageKey"
    from recipe_ingredients where recipe_id = ${row.id} order by position
  `;
  const sourceSteps = await sql<{ text: string; durationS: number | null; lineageKey: string }[]>`
    select text, duration_s as "durationS", lineage_key as "lineageKey"
    from recipe_steps where recipe_id = ${row.id} order by position
  `;

  const targetServings = input.servings ?? row.servings;
  let targetServingsMax =
    input.servingsMax !== undefined
      ? input.servingsMax
      : targetServings === row.servings
        ? row.servingsMax
        : null;
  if (targetServingsMax !== null && targetServingsMax <= targetServings) {
    if (input.servingsMax !== undefined) {
      throw invalid([{ path: "servingsMax", message: "Die obere Portionszahl muss über der unteren liegen." }]);
    }
    targetServingsMax = null;
  }
  const factor = row.servings > 0 ? targetServings / row.servings : 1;
  const ingredients = (input.ingredients ?? sourceIngredients.map((item) => ({
    amount:
      item.amount === null
        ? null
        : scaleAmount(Number(item.amount), item.unitKey, factor),
    unit: item.unitKey as never,
    name: item.name,
    note: item.note,
    lineageKey: item.lineageKey,
  })));
  const steps = (input.steps ?? sourceSteps.map((item) => ({
    text: item.text,
    durationS: item.durationS,
    lineageKey: item.lineageKey,
  })));

  const newId = await sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      insert into recipes (owner_id, title, description, servings, servings_max, baking_temperature, baking_time,
                           source_type, source_url, raw_text, transcript, original_lang, visibility, parent_id)
      values (${user.id}, ${input.title ?? row.title}, ${row.description}, ${targetServings}, ${targetServingsMax},
              ${row.bakingTemperature}, ${row.bakingTime},
              ${row.sourceType}, ${row.sourceUrl}, ${row.rawText}, ${row.transcript},
              ${row.originalLang}, ${row.visibility}, ${row.id})
      returning id
    `;
    const created = rows[0];
    if (!created) throw new Error("fork_failed");
    await writeLines(
      tx as never,
      created.id,
      ingredients.map((item) => ({
        amount: item.amount ?? null,
        unit: item.unit ?? null,
        name: item.name,
        note: item.note ?? null,
        lineageKey: "lineageKey" in item ? item.lineageKey : undefined,
      })),
      steps.map((item) => ({
        text: item.text,
        durationS: item.durationS ?? null,
        lineageKey: "lineageKey" in item ? item.lineageKey : undefined,
      })),
    );
    const tagRows = await tx<{ slug: string; weight: string; genus: string | null }[]>`
      select t.slug, rt.weight, t.genus
      from recipe_tags rt join tags t on t.id = rt.tag_id where rt.recipe_id = ${row.id}
    `;
    await attachTags(
      tx as never,
      created.id,
      tagRows.map((tag) => tag.slug),
      user.id,
      Object.fromEntries(tagRows.map((tag) => [tag.slug, Number(tag.weight)])),
      Object.fromEntries(tagRows.filter((tag) => tag.genus).map((tag) => [tag.slug, tag.genus as string])),
    );
    if (row.ownerId !== user.id) {
      await notify(tx as never, row.ownerId, "variation", {
        recipeId: created.id,
        title: input.title ?? row.title,
        from: user.name,
        originalId: row.id,
      }, `variation:${created.id}`);
    }
    return created.id;
  });
  bumpSearchCache();

  const fresh = await requireRecipeRow(newId);
  return ok(c, await detailFor(fresh, { view: true, comment: true, edit: true, share: true }, user.id), 201);
});

recipes.get("/:id/diff", async (c) => {
  const user = c.get("user");
  const token = linkToken(c);
  const { row } = await requireVisible(user.id, idParam(c), token);
  if (!row.parentId) throw invalid("recipe_has_no_parent");
  const parent = await requireVisible(user.id, row.parentId, token);
  const sql = db();
  const [a, b] = await Promise.all([
    sql<{ position: number; amount: string | null; unitKey: string | null; name: string; note: string | null; lineageKey: string }[]>`
      select position, amount, unit_key as "unitKey", name, note, lineage_key as "lineageKey"
      from recipe_ingredients where recipe_id = ${parent.row.id} order by position
    `,
    sql<{ position: number; amount: string | null; unitKey: string | null; name: string; note: string | null; lineageKey: string }[]>`
      select position, amount, unit_key as "unitKey", name, note, lineage_key as "lineageKey"
      from recipe_ingredients where recipe_id = ${row.id} order by position
    `,
  ]);
  const [aSteps, bSteps] = await Promise.all([
    sql<{ position: number; text: string; durationS: number | null; lineageKey: string }[]>`
      select position, text, duration_s as "durationS", lineage_key as "lineageKey"
      from recipe_steps where recipe_id = ${parent.row.id} order by position
    `,
    sql<{ position: number; text: string; durationS: number | null; lineageKey: string }[]>`
      select position, text, duration_s as "durationS", lineage_key as "lineageKey"
      from recipe_steps where recipe_id = ${row.id} order by position
    `,
  ]);
  const toLine = (item: (typeof a)[number]) => ({
    lineageKey: item.lineageKey,
    amount: item.amount === null ? null : Number(item.amount),
    unit: item.unitKey,
    name: item.name,
    note: item.note,
    position: item.position,
  });
  return ok(c, {
    predecessorId: parent.row.id,
    variationId: row.id,
    predecessorChanged: Boolean(
      row.forkedAt && new Date(parent.row.updatedAt) > new Date(row.forkedAt),
    ),
    ingredients: diffLines(a.map(toLine), b.map(toLine), { fields: INGREDIENT_DIFF_FIELDS }),
    steps: diffLines(
      aSteps.map((item) => ({ ...item, lineageKey: item.lineageKey })),
      bSteps.map((item) => ({ ...item, lineageKey: item.lineageKey })),
      { fields: STEP_DIFF_FIELDS },
    ),
  });
});

/* ---------------------------------------------------------------- comments */

recipes.get("/:id/comments", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c), linkToken(c));
  return ok(c, await commentsFor(row.id));
});

recipes.post("/:id/comments", async (c) => {
  const user = c.get("user");
  const { row, access } = await requireVisible(user.id, idParam(c), linkToken(c));
  if (!access.comment) throw forbidden();
  const input = await body(c, CommentInput);
  const sql = db();
  const created = await sql.begin(async (tx) => {
    let rows;
    try {
      rows = await tx<{ id: string }[]>`
        insert into comments (recipe_id, author_id, parent_id, body)
        values (${row.id}, ${user.id}, ${input.parentId ?? null}, ${input.body.trim()})
        returning id
      `;
    } catch (error) {
      throw invalid((error as Error).message);
    }
    const comment = rows[0];
    if (!comment) throw new Error("comment_failed");
    if (input.parentId) {
      const parent = await tx<{ authorId: string }[]>`
        select author_id as "authorId" from comments where id = ${input.parentId}
      `;
      if (parent[0] && parent[0].authorId !== user.id) {
        await notify(tx as never, parent[0].authorId, "reply", {
          recipeId: row.id,
          recipeTitle: row.title,
          commentId: comment.id,
          from: user.name,
        }, `comment:${comment.id}`);
      }
    }
    if (row.ownerId !== user.id) {
      await notify(tx as never, row.ownerId, "comment", {
        recipeId: row.id,
        recipeTitle: row.title,
        commentId: comment.id,
        from: user.name,
      }, `comment-owner:${comment.id}`);
    }
    return comment.id;
  });
  const all = await commentsFor(row.id);
  return ok(c, { id: created, comments: all }, 201);
});

recipes.delete("/:id/comments/:commentId", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  const rows = await sql<{ authorId: string }[]>`
    select author_id as "authorId" from comments where id = ${idParam(c, "commentId")} and recipe_id = ${row.id}
  `;
  const comment = rows[0];
  if (!comment) throw notFound();
  if (comment.authorId !== user.id && row.ownerId !== user.id) throw forbidden();
  await sql`update comments set deleted_at = now() where id = ${idParam(c, "commentId")}`;
  return ok(c, { deleted: true });
});

/** Undo of a soft delete. The body is kept, so the text comes back. */
recipes.post("/:id/comments/:commentId/restore", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  const rows = await sql<{ authorId: string; deletedAt: Date | null }[]>`
    select author_id as "authorId", deleted_at as "deletedAt" from comments
    where id = ${idParam(c, "commentId")} and recipe_id = ${row.id}
  `;
  const comment = rows[0];
  if (!comment) throw notFound();
  if (comment.authorId !== user.id && row.ownerId !== user.id) throw forbidden();
  if (comment.deletedAt) {
    await sql`update comments set deleted_at = null where id = ${idParam(c, "commentId")}`;
  }
  return ok(c, { restored: true });
});

/* ----------------------------------------------------------- private links */

type PrivateLinkRow = {
  id: string;
  tokenHash: string;
  tokenEnc: string | null;
  createdAt: Date;
  revokedAt: Date | null;
};

/** The token of a stored share link, or null when its sealed copy is unusable. */
async function privateLinkToken(link: PrivateLinkRow): Promise<string | null> {
  if (!link.tokenEnc) return null;
  const token = await openSecret(link.tokenEnc);
  if (!token) return null;
  const hash = await sha256hex(token);
  return hash === link.tokenHash ? token : null;
}

function privateLinkUrl(recipeId: string, token: string): string {
  return `${env.appOrigin}/r/${recipeId}?link=${token}`;
}

recipes.get("/:id/links", async (c) => {
  const user = c.get("user");
  const row = await requireRecipeRow(idParam(c));
  if (row.ownerId !== user.id) throw forbidden();
  const sql = db();
  const links = await sql<PrivateLinkRow[]>`
    select id, token_hash as "tokenHash", token_enc as "tokenEnc",
           created_at as "createdAt", revoked_at as "revokedAt"
    from private_links where recipe_id = ${row.id} and revoked_at is null
    order by created_at desc
  `;
  const active = await Promise.all(
    links.map(async (link) => {
      const token = await privateLinkToken(link);
      return {
        id: link.id,
        url: token ? privateLinkUrl(row.id, token) : null,
        createdAt: new Date(link.createdAt).toISOString(),
        revokedAt: link.revokedAt ? link.revokedAt.toISOString() : null,
      };
    }),
  );
  return ok(c, active);
});

recipes.post("/:id/links", async (c) => {
  const user = c.get("user");
  const row = await requireRecipeRow(idParam(c));
  if (row.ownerId !== user.id) throw forbidden();
  if (row.visibility === "private") throw conflict("Ein privates Rezept lässt sich nicht teilen.");
  const sql = db();
  const outcome = await sql.begin(async (tx) => {
    // One owner may open the dialog twice at once. Serialise per recipe.
    await tx`select id from recipes where id = ${row.id} for update`;
    const existing = await tx<PrivateLinkRow[]>`
      select id, token_hash as "tokenHash", token_enc as "tokenEnc",
             created_at as "createdAt", revoked_at as "revokedAt"
      from private_links
      where recipe_id = ${row.id} and revoked_at is null
      order by created_at desc
    `;
    for (const link of existing) {
      const token = await privateLinkToken(link);
      if (!token) continue;
      // Keep the newest reusable link. Older active links are duplicates.
      await tx`
        update private_links set revoked_at = now()
        where recipe_id = ${row.id} and revoked_at is null and id <> ${link.id}
      `;
      return {
        status: 200 as const,
        link: {
          id: link.id,
          url: privateLinkUrl(row.id, token),
          createdAt: new Date(link.createdAt).toISOString(),
          revokedAt: null,
        },
      };
    }
    if (existing.length > 0) {
      // Legacy or unreadable rows cannot be shown again. Retire them so one
      // active link remains after this create.
      await tx`
        update private_links set revoked_at = now()
        where recipe_id = ${row.id} and revoked_at is null
      `;
    }
    const token = randomToken(32);
    const hash = await sha256hex(token);
    const sealed = await sealSecret(token);
    const rows = await tx<{ id: string; createdAt: Date }[]>`
      insert into private_links (recipe_id, token_hash, created_by, token_enc)
      values (${row.id}, ${hash}, ${user.id}, ${sealed}) returning id, created_at as "createdAt"
    `;
    const link = rows[0];
    if (!link) throw new Error("link_failed");
    return {
      status: 201 as const,
      link: {
        id: link.id,
        url: privateLinkUrl(row.id, token),
        createdAt: new Date(link.createdAt).toISOString(),
        revokedAt: null,
      },
    };
  });
  return ok(c, outcome.link, outcome.status);
});

recipes.delete("/:id/links/:linkId", async (c) => {
  const user = c.get("user");
  const row = await requireRecipeRow(idParam(c));
  if (row.ownerId !== user.id) throw forbidden();
  const sql = db();
  await sql`
    update private_links set revoked_at = now()
    where id = ${idParam(c, "linkId")} and recipe_id = ${row.id}
  `;
  return ok(c, { revoked: true });
});

/* ----------------------------------------------------------------- export */

recipes.post("/:id/export", async (c) => {
  const user = c.get("user");
  const { row } = await requireVisible(user.id, idParam(c));
  const sql = db();
  const rows = await sql<{ id: string }[]>`
    insert into jobs (user_id, kind, payload, state)
    values (${user.id}, 'export_pdf', ${sql.json({ recipeId: row.id } as never)}, 'queued')
    returning id
  `;
  return ok(c, { jobId: rows[0]?.id, state: "queued" }, 202);
});
