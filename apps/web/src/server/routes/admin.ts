import { Hono } from "hono";
import {
  PLATFORMS,
  PlatformCredential,
  PlatformCredentialInput,
  PlatformName,
  PlatformTestResult,
  type AdminPeoplePage,
  type AdminPerson,
  type AdminPersonProfile,
  type Profile,
} from "@rezeptor/contracts";
import { personSearchPattern, sealSecret, cookieSessionProblem } from "@rezeptor/core";
import { db } from "@rezeptor/db";
import { forgetInviteGrant, requireUser } from "../auth";
import { ACCESS_INVITE_ANNOUNCEMENT_KEY, announceAccessInvites } from "../announcement";
import { forbidden, invalid, notFound, ok, ApiError } from "../errors";
import { buildLogQuery, parseLogFilters, toLogEntry, type LogRow } from "../log-query";
import {
  RECIPE_SELECT,
  mapFlat,
  toSummaries,
  type FlatRecipe,
} from "../repo";
import { publicUser } from "../serializers";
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
 * One person for the admin view. Admins see the full profile even when the
 * person hides the friend list or keeps recipes private. Members never reach
 * this route, and their profile rule stays unchanged.
 */
admin.get("/people/:id", async (c) => {
  const user = c.get("user");
  requireAdmin(user.role);
  const targetId = idParam(c);
  const sql = db();
  const users = await sql<
    {
      id: string;
      name: string;
      email: string | null;
      role: AdminPerson["role"];
      avatarUrl: string | null;
      createdAt: Date;
      deletedAt: Date | null;
      friendListVisible: boolean;
    }[]
  >`
    select id, name, email, role, avatar_url as "avatarUrl",
           created_at as "createdAt", deleted_at as "deletedAt",
           friend_list_visible as "friendListVisible"
    from users
    where id = ${targetId} and deleted_at is null
  `;
  const target = users[0];
  if (!target) throw notFound();

  // No visibility filter here: the admin view lists every recipe of the person.
  const recipeRows = await sql.unsafe<FlatRecipe[]>(
    `${RECIPE_SELECT} where r.owner_id = $1 and r.deleted_at is null and r.archived_at is null
       and r.parent_id is null
     order by r.updated_at desc limit 100`,
    [targetId],
  );
  const variationRows = await sql.unsafe<FlatRecipe[]>(
    `${RECIPE_SELECT} where r.owner_id = $1 and r.deleted_at is null and r.archived_at is null
       and r.parent_id is not null
     order by r.updated_at desc limit 100`,
    [targetId],
  );

  const friends = await sql<{ id: string; name: string; avatarUrl: string | null; deletedAt: Date | null }[]>`
    select u.id, u.name, u.avatar_url as "avatarUrl", u.deleted_at as "deletedAt"
    from friendships f
    join users u on u.id = case when f.user_low = ${targetId} then f.user_high else f.user_low end
    where f.status = 'accepted' and (f.user_low = ${targetId} or f.user_high = ${targetId})
    order by u.name limit 200
  `;

  const low = user.id < targetId ? user.id : targetId;
  const high = user.id < targetId ? targetId : user.id;
  const relation = await sql<{ status: string }[]>`
    select status from friendships
    where user_low = ${low} and user_high = ${high} and status = 'accepted'
  `;

  const profile: Profile = {
    user: publicUser({
      id: target.id,
      name: target.name,
      avatarUrl: target.avatarUrl,
      deletedAt: target.deletedAt,
    }),
    isFriend: relation.length > 0,
    friendListVisible: target.friendListVisible,
    friendRequest: null,
    friends: friends.map((friend) => publicUser(friend)),
    recipes: await toSummaries(recipeRows.map(mapFlat), user.id),
    variations: await toSummaries(variationRows.map(mapFlat), user.id),
  };

  return ok(c, {
    person: {
      id: target.id,
      name: target.name,
      email: target.email,
      role: target.role,
      avatarUrl: target.avatarUrl,
      createdAt: target.createdAt.toISOString(),
    },
    profile,
  } satisfies AdminPersonProfile);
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
