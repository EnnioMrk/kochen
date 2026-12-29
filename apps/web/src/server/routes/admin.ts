import { Hono } from "hono";
import {
  PLATFORMS,
  PlatformCredential,
  PlatformCredentialInput,
  PlatformName,
  PlatformTestResult,
  type AdminPeoplePage,
  type AdminPerson,
  type Profile,
} from "@rezeptor/contracts";
import { personSearchPattern, sealSecret, cookieSessionProblem } from "@rezeptor/core";
import { db } from "@rezeptor/db";
import { forgetInviteGrant, requireUser } from "../auth";
import { ACCESS_INVITE_ANNOUNCEMENT_KEY, announceAccessInvites } from "../announcement";
import { conflict, forbidden, invalid, notFound, ok, ApiError } from "../errors";
import { forgetUser } from "../user-cache";
import { buildLogQuery, parseLogFilters, toLogEntry, type LogRow } from "../log-query";
import {
  RECIPE_SELECT,
  mapFlat,
  toSummaries,
  type FlatRecipe,
} from "../repo";
import { publicUser } from "../serializers";
import { bumpSearchCache } from "../search-cache";
import { body, idParam } from "../validate";
import type { AppEnv } from "../types";

export const admin = new Hono<AppEnv>();
admin.use("*", requireUser);

function requireAdmin(role: string): void {
  if (role !== "admin" && role !== "owner") throw forbidden();
}

type CredentialRow = {
  platform: string;
  username: string | null;
  passwordEnc: string | null;
  cookiesEnc: string | null;
  updatedAt: Date;
  updatedByName: string | null;
};

function toPublic(row: CredentialRow): PlatformCredential {
  return {
    platform: PlatformName.parse(row.platform),
    username: row.username,
    hasPassword: Boolean(row.passwordEnc),
    hasCookies: Boolean(row.cookiesEnc),
    updatedAt: row.updatedAt.toISOString(),
    updatedByName: row.updatedByName,
  };
}

/** Every platform, also the ones without a row, so the form always renders. */admin.get("/platforms", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const sql = db();
  const rows = await sql<CredentialRow[]>`
    select p.platform,
           p.username,
           p.password_enc as "passwordEnc",
           p.cookies_enc as "cookiesEnc",
           p.updated_at as "updatedAt",
           u.name as "updatedByName"
    from platform_credentials p
    left join users u on u.id = p.updated_by
  `;
  const byPlatform = new Map(rows.map((row) => [row.platform, toPublic(row)]));
  return ok(
    c,
    PLATFORMS.map(
      (platform) =>
        byPlatform.get(platform) ?? {
          platform,
          username: null,
          hasPassword: false,
          hasCookies: false,
          updatedAt: new Date(0).toISOString(),
          updatedByName: null,
        },
    ),
  );
});

admin.put("/platforms/:platform", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const platform = PLATFORMS.find((name) => name === c.req.param("platform"));
  if (!platform) throw invalid("platform");
  const input = await body(c, PlatformCredentialInput);
  const sql = db();

  if (input.cookies) {
    const problem = cookieSessionProblem(platform, input.cookies);
    if (problem) throw new ApiError("validation_failed", 400, problem);
  }

  const [existing] = await sql<{ username: string | null; passwordEnc: string | null; cookiesEnc: string | null }[]>`
    select username, password_enc as "passwordEnc", cookies_enc as "cookiesEnc"
    from platform_credentials where platform = ${platform}
  `;

  const username =
    input.username !== undefined ? input.username?.trim() || null : existing?.username ?? null;
  const passwordEnc =
    input.password !== undefined
      ? input.password
        ? await sealSecret(input.password)
        : null
      : existing?.passwordEnc ?? null;
  const cookiesEnc =
    input.cookies !== undefined
      ? input.cookies
        ? await sealSecret(input.cookies)
        : null
      : existing?.cookiesEnc ?? null;

  await sql`
    insert into platform_credentials (platform, username, password_enc, cookies_enc, updated_by, updated_at)
    values (${platform}, ${username}, ${passwordEnc}, ${cookiesEnc}, ${user.id}, now())
    on conflict (platform) do update
      set username = excluded.username,
          password_enc = excluded.password_enc,
          cookies_enc = excluded.cookies_enc,
          updated_by = excluded.updated_by,
          updated_at = now()
  `;

  return ok(c, {
    platform,
    username,
    hasPassword: Boolean(passwordEnc),
    hasCookies: Boolean(cookiesEnc),
    updatedAt: new Date().toISOString(),
    updatedByName: user.name,
  } satisfies PlatformCredential);
});

admin.delete("/platforms/:platform", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const platform = PLATFORMS.find((name) => name === c.req.param("platform"));
  if (!platform) throw invalid("platform");
  const sql = db();
  await sql`delete from platform_credentials where platform = ${platform}`;
  return ok(c, { deleted: true });
});

/** The operator log, newest first, with a search and two filters. */
admin.get("/logs", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const filters = parseLogFilters(c.req.query());
  const { text, values } = buildLogQuery(filters);
  const rows = await db().unsafe<LogRow[]>(text, values);
  const items = rows.slice(0, filters.limit).map(toLogEntry);
  const nextCursor = rows.length > filters.limit ? items.at(-1)?.id ?? null : null;
  return ok(c, { items, nextCursor });
});

/**
 * A login test runs in the worker: only that image has yt-dlp. The job reads
 * one stable public item with the stored cookies, so the answer is real.
 */
admin.post("/platforms/:platform/test", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const platform = PLATFORMS.find((name) => name === c.req.param("platform"));
  if (!platform) throw invalid("platform");
  const sql = db();

  const [running] = await sql<{ id: string }[]>`
    select id from jobs
    where user_id = ${user.id}
      and kind = 'platform_test'
      and state in ('queued', 'fetching', 'normalizing', 'understanding')
      and payload->>'platform' = ${platform}
    order by created_at desc
    limit 1
  `;
  if (running) return ok(c, { jobId: running.id });

  const rows = await sql<{ id: string }[]>`
    insert into jobs (user_id, kind, payload)
    values (${user.id}, 'platform_test', ${sql.json({ platform } as never)})
    returning id
  `;
  const created = rows[0];
  if (!created) throw new Error("test_job_failed");
  return ok(c, { jobId: created.id }, 202);
});

admin.get("/tests/:jobId", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const sql = db();
  const rows = await sql<
    { state: string; payload: { result?: unknown }; lastError: string | null }[]
  >`
    select state, payload, last_error as "lastError"
    from jobs
    where id = ${idParam(c, "jobId")} and user_id = ${user.id} and kind = 'platform_test'
  `;
  const job = rows[0];
  if (!job) throw notFound();
  const parsed = PlatformTestResult.safeParse(job.payload?.result);
  return ok(c, {
    jobId: c.req.param("jobId"),
    state: job.state,
    running: !["done", "failed"].includes(job.state),
    result: parsed.success ? parsed.data : null,
    message: job.lastError,
  });
});

/* ---- people -------------------------------------------------------------- */

function boundedInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/**
 * Every account except deleted ones, newest first. Admins need the full list
 * and the email, so this is separate from the member people search.
 */
admin.get("/people", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const q = (c.req.query("q") ?? "").trim();
  if (q.length > 80) throw invalid("query_too_long");
  const limit = boundedInt(c.req.query("limit"), 100, 1, 200);
  const offset = boundedInt(c.req.query("offset"), 0, 0, 1_000_000);
  const pattern = personSearchPattern(q);
  const match = q !== "";
  const sql = db();

  const [countRow] = await sql<{ total: number }[]>`
    select count(*)::int as total
    from users u
    where u.deleted_at is null
      and (not ${match}
           or u.name ilike ${pattern} escape '\\'
           or u.first_name ilike ${pattern} escape '\\'
           or u.last_name ilike ${pattern} escape '\\'
           or u.email ilike ${pattern} escape '\\')
  `;
  const rows = await sql<
    {
      id: string;
      name: string;
      email: string | null;
      role: AdminPerson["role"];
      avatarUrl: string | null;
      createdAt: Date;
    }[]
  >`
    select u.id,
           u.name,
           u.email,
           u.role,
           u.avatar_url as "avatarUrl",
           u.created_at as "createdAt"
    from users u
    where u.deleted_at is null
      and (not ${match}
           or u.name ilike ${pattern} escape '\\'
           or u.first_name ilike ${pattern} escape '\\'
           or u.last_name ilike ${pattern} escape '\\'
           or u.email ilike ${pattern} escape '\\')
    order by u.created_at desc, u.id
    limit ${limit + 1}
    offset ${offset}
  `;

  const items: AdminPerson[] = rows.slice(0, limit).map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarUrl: row.avatarUrl,
    createdAt: row.createdAt.toISOString(),
  }));
  const nextOffset = rows.length > limit ? offset + limit : null;
  return ok(c, {
    items,
    total: countRow?.total ?? 0,
    limit,
    offset,
    nextOffset,
  } satisfies AdminPeoplePage);
});

/**
 * Soft-delete one account. The row stays as a tombstone for recipes, comments
 * and variations. Personal fields are cleared, the access grant is revoked,
 * pending invites are closed, and the auth caches are dropped at once so the
 * next request of that person is refused.
 *
 * Rules: admins and owners may delete any other account; nobody may delete
 * their own account; the last active owner stays.
 */
admin.delete("/people/:id", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const targetId = idParam(c);
  if (targetId === user.id) throw invalid("cannot_delete_self");
  const sql = db();

  const target = await sql.begin(async (tx) => {
    const rows = await tx<{ id: string; role: AdminPerson["role"]; platformSub: string }[]>`
      select id, role, platform_sub as "platformSub"
      from users
      where id = ${targetId} and deleted_at is null
      for update
    `;
    const row = rows[0];
    if (!row) return null;

    if (row.role === "owner") {
      const [others] = await tx<{ count: number }[]>`
        select count(*)::int as count
        from users
        where role = 'owner' and deleted_at is null and id <> ${targetId}
      `;
      if ((others?.count ?? 0) === 0) {
        throw conflict("Der letzte Betreiber kann nicht gelöscht werden.");
      }
    }

    await tx`
      update users
      set deleted_at = now(),
          email = null,
          first_name = '',
          last_name = '',
          name = '',
          avatar_url = null,
          theme = null
      where id = ${targetId} and deleted_at is null
    `;
    await tx`
      update access_grants
      set revoked_at = now()
      where platform_sub = ${row.platformSub} and revoked_at is null
    `;
    await tx`
      update access_invites
      set revoked_at = now()
      where creator_id = ${targetId} and used_at is null and revoked_at is null
    `;
    await tx`
      delete from friend_invites
      where owner_id = ${targetId} and used_at is null
    `;
    await tx`
      delete from friendships
      where (user_low = ${targetId} or user_high = ${targetId}) and status = 'pending'
    `;
    await tx`
      delete from push_subscriptions where user_id = ${targetId}
    `;
    await tx`
      delete from notifications where user_id = ${targetId}
    `;
    await tx`
      delete from timers where user_id = ${targetId}
    `;
    return row;
  });

  if (!target) throw notFound();
  forgetUser(target.platformSub);
  forgetInviteGrant(target.platformSub);
  return ok(c, { deleted: true, id: targetId });
});

/**
 * Soft-delete every active recipe of one account. The account stays. The
 * recipes go to the trash like a single recipe delete. Rule: admins and
 * owners may do this, also for their own account; the profile button shows
 * only on another account, like the account delete button.
 */
admin.post("/people/:id/recipes/delete", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const targetId = idParam(c);
  const sql = db();

  const [target] = await sql<{ id: string }[]>`
    select id from users where id = ${targetId} and deleted_at is null
  `;
  if (!target) throw notFound();

  const rows = await sql<{ id: string }[]>`
    update recipes
    set deleted_at = now(), archived_at = now()
    where owner_id = ${targetId} and deleted_at is null
    returning id
  `;
  bumpSearchCache();
  return ok(c, { deleted: rows.length, id: targetId });
});

/* ---- access through an invite ------------------------------------------- */

/**
 * The platform admin cannot see this grant: the code lives in this app. The
 * app admin gets the list and the one switch that closes the door again.
 */
admin.get("/invited-access", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const sql = db();
  const rows = await sql<
    {
      platformSub: string;
      email: string | null;
      name: string | null;
      grantedByName: string | null;
      createdAt: Date;
    }[]
  >`
    select g.platform_sub as "platformSub",
           coalesce(g.email, u.email) as email,
           u.name,
           c.name as "grantedByName",
           g.created_at as "createdAt"
    from access_grants g
    left join users u on u.platform_sub = g.platform_sub
    left join users c on c.id = g.granted_by
    where g.revoked_at is null
    order by g.created_at desc
    limit 200
  `;
  return ok(c, rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })));
});

/** Bell and push, once. Repeated calls reach only accounts that missed it. */
admin.post("/announce-access-invites", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const sent = await announceAccessInvites(db());
  return ok(c, { sent, key: ACCESS_INVITE_ANNOUNCEMENT_KEY });
});

admin.delete("/invited-access/:sub", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const sub = (c.req.param("sub") ?? "").trim();
  if (!sub || sub.length > 200) throw invalid("platform_sub");
  const sql = db();
  const rows = await sql<{ platformSub: string }[]>`
    update access_grants
    set revoked_at = now()
    where platform_sub = ${sub} and revoked_at is null
    returning platform_sub as "platformSub"
  `;
  if (!rows[0]) throw notFound();
  forgetInviteGrant(sub);
  return ok(c, { revoked: true });
});
