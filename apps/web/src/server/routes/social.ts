import { Hono } from "hono";
import { z } from "zod";
import { escapeLikePattern, personRelation, personSearchPattern, rankFriendSuggestions } from "@rezeptor/core";
import { ThemeChoice, type PersonSearchResult, type Profile } from "@rezeptor/contracts";
import { db } from "@rezeptor/db";
import { requireUser } from "../auth";
import { buildAssets } from "../build-info";
import { env } from "../env";
import { forbidden, invalid, notFound, ok } from "../errors";
import { rateLimit } from "../ai";
import { currentLimits } from "../limits";
import { randomToken, sha256hex } from "../crypto";
import { notify } from "../notify";
import {
  RECIPE_SELECT,
  accessForRecipe,
  friendIdsOf,
  mapFlat,
  requireRecipeRow,
  toSummaries,
  type FlatRecipe,
} from "../repo";
import { publicUser, type UserRow } from "../serializers";
import type { AppEnv } from "../types";
import { forgetUser } from "../user-cache";
import { body, idParam, linkToken } from "../validate";

export const social = new Hono<AppEnv>();
/* This router mounts at `/api`, next to open routes such as an invite
   redeem. A wildcard here would close them, so the guard names its paths. */
for (const path of ["/me", "/friends", "/friends/*", "/profiles/*", "/links/*", "/people/*"]) {
  social.use(path, requireUser);
}

/* --------------------------------------------------------------------- me */

social.get("/me", async (c) => {
  const user = c.get("user");
  const sql = db();
  const [unread, invited, limits, assets] = await Promise.all([
    sql<{ count: number }[]>`
      select count(*)::int as count from notifications where user_id = ${user.id} and read_at is null
    `,
    sql<{ count: number }[]>`
      select count(*)::int as count from friendships
      where status = 'pending' and (user_low = ${user.id} or user_high = ${user.id}) and requested_by <> ${user.id}
    `,
    currentLimits(),
    buildAssets(),
  ]);
  return ok(c, {
    ...user,
    createdAt: new Date().toISOString(),
    unreadNotifications: unread[0]?.count ?? 0,
    friendRequests: invited[0]?.count ?? 0,
    // Session payload: every page reads these once, so no page repeats the
    // limits, push key or build check as a second request.
    limits,
    push: { publicKey: env.vapid.publicKey, enabled: Boolean(env.vapid.publicKey) },
    assets,
  });
});

social.patch("/me", async (c) => {
  const user = c.get("user");
  const NamePart = z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\u0000-\u001F\u007F]+$/, "name has a control character");
  const input = await body(
    c,
    z
      .object({
        friendListVisible: z.boolean().optional(),
        cookingView: z.enum(["steps", "overview"]).optional(),
        tutorialDone: z.boolean().optional(),
        theme: ThemeChoice.nullable().optional(),
        firstName: NamePart.optional(),
        lastName: NamePart.optional(),
      })
      .refine(
        (value) => (value.firstName === undefined) === (value.lastName === undefined),
        { message: "firstName and lastName go together", path: ["lastName"] },
      ),
  );
  const sql = db();
  // `sql.json` sends OID 3802. A text parameter with a ::jsonb cast would be
  // JSON-encoded twice by the driver and arrive as a jsonb string.
  const themeValue = input.theme === undefined || input.theme === null ? null : sql.json(input.theme);
  const firstName = input.firstName ?? null;
  const lastName = input.lastName ?? null;
  const displayName = firstName === null ? null : `${firstName} ${lastName}`;
  await sql`
    update users set
      friend_list_visible = coalesce(${input.friendListVisible ?? null}, friend_list_visible),
      cooking_view = coalesce(${input.cookingView ?? null}, cooking_view),
      first_name = case when ${firstName === null} then first_name else ${firstName} end,
      last_name = case when ${lastName === null} then last_name else ${lastName} end,
      name = case when ${displayName === null} then name else ${displayName} end,
      tutorial_done_at = case
        when ${input.tutorialDone === undefined} then tutorial_done_at
        when ${input.tutorialDone === true} then now()
        else null
      end,
      theme = case
        when ${input.theme === undefined} then theme
        else ${themeValue}
      end
    where id = ${user.id}
  `;
  forgetUser(user.platformSub);
  return ok(c, { updated: true });
});

/* ---------------------------------------------------------------- friends */

type FriendUser = { id: string; name: string; avatarUrl: string | null; deletedAt: Date | null };

async function friendsFor(userId: string) {
  const sql = db();
  const rows = await sql<FriendUser[]>`
    select u.id, u.name, u.avatar_url as "avatarUrl", u.deleted_at as "deletedAt"
    from friendships f
    join users u on u.id = case when f.user_low = ${userId} then f.user_high else f.user_low end
    where f.status = 'accepted' and (f.user_low = ${userId} or f.user_high = ${userId})
    order by u.name
  `;
  return rows.map((row) => publicUser({ ...row, deletedAt: row.deletedAt }));
}

async function suggestionsFor(userId: string) {
  const sql = db();
  // One query: every accepted friendship of every accepted friend of mine.
  // The joins already drop me, my existing friends and deleted accounts, so
  // the ranking below only has to order the rows.
  const rows = await sql<
    {
      candidateId: string;
      sourceId: string;
      mySince: Date;
      sourceSince: Date;
      name: string;
      avatarUrl: string | null;
    }[]
  >`
    with mine as (
      select case when f.user_low = ${userId} then f.user_high else f.user_low end as friend_id,
             coalesce(f.accepted_at, f.created_at) as since
      from friendships f
      where f.status = 'accepted' and (f.user_low = ${userId} or f.user_high = ${userId})
    )
    select
      case when f.user_low = mine.friend_id then f.user_high else f.user_low end as "candidateId",
      mine.friend_id as "sourceId",
      mine.since as "mySince",
      coalesce(f.accepted_at, f.created_at) as "sourceSince",
      u.name, u.avatar_url as "avatarUrl"
    from mine
    join friendships f
      on f.status = 'accepted'
     and (f.user_low = mine.friend_id or f.user_high = mine.friend_id)
    join users u on u.id = case when f.user_low = mine.friend_id then f.user_high else f.user_low end
    where u.deleted_at is null
      and case when f.user_low = mine.friend_id then f.user_high else f.user_low end <> ${userId}
      and not exists (
        select 1 from mine other
        where other.friend_id = case when f.user_low = mine.friend_id then f.user_high else f.user_low end
      )
  `;
  const people = new Map(rows.map((row) => [row.candidateId, row]));
  const ranked = rankFriendSuggestions(rows);
  return ranked.map(({ candidateId, mutualCount }) => {
    const person = people.get(candidateId)!;
    return {
      ...publicUser({ id: candidateId, name: person.name, avatarUrl: person.avatarUrl, deletedAt: null }),
      mutualCount,
    };
  });
}

social.get("/people/search", async (c) => {
  const user = c.get("user");
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 2) return ok(c, { people: [] satisfies PersonSearchResult[] });
  if (q.length > 80) throw invalid("query_too_long");
  rateLimit(`people-search:${user.id}`, 60, 60_000);

  const pattern = personSearchPattern(q);
  const prefix = `${escapeLikePattern(q)}%`;
  const sql = db();
  const rows = await sql<
    {
      id: string;
      name: string;
      avatarUrl: string | null;
      deletedAt: Date | null;
      relationStatus: string | null;
    }[]
  >`
    select u.id, u.name, u.avatar_url as "avatarUrl", u.deleted_at as "deletedAt",
           f.status as "relationStatus"
    from users u
    left join friendships f
      on f.user_low = least(${user.id}::uuid, u.id)
     and f.user_high = greatest(${user.id}::uuid, u.id)
    where u.deleted_at is null
      and u.id <> ${user.id}
      and (u.name ilike ${pattern} escape '\\'
           or u.first_name ilike ${pattern} escape '\\'
           or u.last_name ilike ${pattern} escape '\\')
    order by (lower(u.name) = lower(${q})) desc,
             (u.name ilike ${prefix} escape '\\') desc,
             u.name, u.id
    limit 20
  `;
  const people: PersonSearchResult[] = rows.map((row) => ({
    ...publicUser({
      id: row.id,
      name: row.name,
      avatarUrl: row.avatarUrl,
      deletedAt: row.deletedAt,
    }),
    relation: personRelation(row.relationStatus ? { status: row.relationStatus } : null),
  }));
  return ok(c, { people });
});

social.get("/friends", async (c) => {
  return ok(c, await friendsFor(c.get("user").id));
});

social.get("/friends/suggestions", async (c) => {
  return ok(c, await suggestionsFor(c.get("user").id));
});

social.post("/friends/invites", async (c) => {
  const user = c.get("user");
  const token = randomToken(32);
  const hash = await sha256hex(token);
  const sql = db();
  await sql`
    insert into friend_invites (owner_id, token_hash, expires_at)
    values (${user.id}, ${hash}, now() + interval '7 days')
  `;
  return ok(
    c,
    {
      url: new URL(`/f/${token}`, env.appOrigin).toString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
    },
    201,
  );
});

social.post("/friends/request", async (c) => {
  const user = c.get("user");
  const input = await body(c, z.object({ token: z.string().min(10).max(200) }));
  const hash = await sha256hex(input.token);
  const sql = db();
  const invites = await sql<{ id: string; ownerId: string }[]>`
    select id, owner_id as "ownerId" from friend_invites
    where token_hash = ${hash} and used_at is null and expires_at > now()
  `;
  const invite = invites[0];
  if (!invite) throw notFound();
  if (invite.ownerId === user.id) throw invalid("self_invite");
  const low = user.id < invite.ownerId ? user.id : invite.ownerId;
  const high = user.id < invite.ownerId ? invite.ownerId : user.id;
  const rows = await sql<{ status: string }[]>`
    insert into friendships (user_low, user_high, status, requested_by)
    values (${low}, ${high}, 'pending', ${user.id})
    on conflict (user_low, user_high) do update
      set status = case when friendships.status = 'accepted' then 'accepted' else 'pending' end
    returning status
  `;
  await sql`update friend_invites set used_at = now() where id = ${invite.id}`;
  if (rows[0]?.status === "pending") {
    await sql.begin(async (tx) => {
      await notify(tx as never, invite.ownerId, "friend_request", { from: user.name, userId: user.id }, `friend-request:${user.id}:${invite.ownerId}`);
    });
  }
  return ok(c, { status: rows[0]?.status ?? "pending" }, 201);
});

type RequestRow = {
  id: string;
  createdAt: Date;
  fromId: string;
  fromName: string;
  fromDeleted: Date | null;
  toId: string;
  toName: string;
  status: string;
};

async function requestsFor(user: { id: string; name: string }) {
  const sql = db();
  return sql<RequestRow[]>`
    select f.user_low || ':' || f.user_high as id,
           f.created_at as "createdAt",
           f.requested_by as "fromId",
           u.name as "fromName", u.deleted_at as "fromDeleted",
           case when f.user_low = ${user.id} then f.user_high else f.user_low end as "toId",
           ${user.name} as "toName",
           f.status
    from friendships f join users u on u.id = f.requested_by
    where f.status = 'pending' and (f.user_low = ${user.id} or f.user_high = ${user.id})
  `;
}

social.get("/friends/requests", async (c) => {
  return ok(c, await requestsFor(c.get("user")));
});

/** One answer for the friends page: three parallel queries, one request. */
social.get("/friends/overview", async (c) => {
  const user = c.get("user");
  const [friends, requests, suggestions] = await Promise.all([
    friendsFor(user.id),
    requestsFor(user),
    suggestionsFor(user.id),
  ]);
  return ok(c, { friends, requests, suggestions });
});


social.post("/friends/requests", async (c) => {
  const user = c.get("user");
  const input = await body(c, z.object({ userId: z.string().uuid() }));
  if (input.userId === user.id) throw invalid("self_request");
  const sql = db();
  const targets = await sql<{ id: string }[]>`
    select id from users where id = ${input.userId} and deleted_at is null
  `;
  if (!targets[0]) throw notFound();
  const low = user.id < input.userId ? user.id : input.userId;
  const high = user.id < input.userId ? input.userId : user.id;
  const rows = await sql<{ status: string; requestedBy: string }[]>`
    insert into friendships (user_low, user_high, status, requested_by)
    values (${low}, ${high}, 'pending', ${user.id})
    on conflict (user_low, user_high) do update
      set status = case when friendships.status = 'denied' then 'pending' else friendships.status end,
          requested_by = case when friendships.status = 'denied' then excluded.requested_by else friendships.requested_by end,
          created_at = case when friendships.status = 'denied' then now() else friendships.created_at end
    returning status, requested_by as "requestedBy"
  `;
  const row = rows[0];
  if (row?.status === "pending" && row.requestedBy === user.id) {
    await sql.begin(async (tx) => {
      await notify(
        tx as never,
        input.userId,
        "friend_request",
        { from: user.name, userId: user.id },
        `friend-request:${user.id}:${input.userId}`,
      );
    });
  }
  return ok(c, { status: row?.status ?? "pending" }, 201);
});

social.post("/friends/requests/:id/accept", async (c) => {
  const user = c.get("user");
  const [low, high] = (c.req.param("id") ?? "").split(":");
  if (!low || !high || !/^[0-9a-f-]{36}$/i.test(low) || !/^[0-9a-f-]{36}$/i.test(high)) {
    throw invalid("bad_request_id");
  }
  const sql = db();
  const rows = await sql<{ requestedBy: string }[]>`
    update friendships set status = 'accepted', accepted_at = now()
    where user_low = ${low}::uuid and user_high = ${high}::uuid
      and status = 'pending' and requested_by <> ${user.id}
      and (user_low = ${user.id} or user_high = ${user.id})
    returning requested_by as "requestedBy"
  `;
  const row = rows[0];
  if (!row) throw notFound();
  await sql.begin(async (tx) => {
    await notify(tx as never, row.requestedBy, "friend_accepted", { from: user.name, userId: user.id }, `friend-accepted:${user.id}:${row.requestedBy}`);
  });
  return ok(c, { status: "accepted" });
});

social.post("/friends/requests/:id/deny", async (c) => {
  const user = c.get("user");
  const [low, high] = (c.req.param("id") ?? "").split(":");
  if (!low || !high || !/^[0-9a-f-]{36}$/i.test(low) || !/^[0-9a-f-]{36}$/i.test(high)) {
    throw invalid("bad_request_id");
  }
  const sql = db();
  await sql`
    update friendships set status = 'denied'
    where user_low = ${low}::uuid and user_high = ${high}::uuid
      and status = 'pending' and requested_by <> ${user.id}
      and (user_low = ${user.id} or user_high = ${user.id})
  `;
  return ok(c, { status: "denied" });
});

social.delete("/friends/:id", async (c) => {
  const user = c.get("user");
  const other = idParam(c);
  const sql = db();
  await sql`
    delete from friendships
    where user_low = least(${user.id}::uuid, ${other}::uuid)
      and user_high = greatest(${user.id}::uuid, ${other}::uuid)
  `;
  return ok(c, { removed: true });
});

/* --------------------------------------------------------------- profiles */

social.get("/profiles/:id", async (c) => {
  const user = c.get("user");
  const targetId = idParam(c);
  const sql = db();
  const users = await sql<
    { id: string; name: string; avatarUrl: string | null; deletedAt: Date | null; friendListVisible: boolean }[]
  >`
    select id, name, avatar_url as "avatarUrl", deleted_at as "deletedAt",
           friend_list_visible as "friendListVisible"
    from users where id = ${targetId}
  `;
  const target = users[0];
  if (!target) throw notFound();
  const isFriend = (await friendIdsOf(user.id)).includes(targetId);
  const isSelf = targetId === user.id;
  const isAdmin = user.role === "admin" || user.role === "owner";
  const low = user.id < targetId ? user.id : targetId;
  const high = user.id < targetId ? targetId : user.id;
  const pendingRows =
    isFriend || isSelf
      ? []
      : await sql<{ status: string; requestedBy: string }[]>`
          select status, requested_by as "requestedBy" from friendships
          where user_low = ${low} and user_high = ${high} and status = 'pending'
        `;
  const pending = pendingRows[0];

  // The profile list must use the same rule as the recipe detail. Every
  // member sees each non-private recipe; only the owner and an admin see a
  // private one.
  const visibleSql = isSelf || isAdmin ? "true" : "r.visibility <> 'private'";
  const recipeRows = await sql.unsafe<FlatRecipe[]>(
    `${RECIPE_SELECT} where r.owner_id = $1 and r.deleted_at is null and r.archived_at is null
       and ${visibleSql} and r.parent_id is null
     order by r.updated_at desc limit 100`,
    [targetId],
  );
  const variationRows = await sql.unsafe<FlatRecipe[]>(
    `${RECIPE_SELECT} where r.owner_id = $1 and r.deleted_at is null and r.archived_at is null
       and ${visibleSql} and r.parent_id is not null
     order by r.updated_at desc limit 100`,
    [targetId],
  );

  const friends = isAdmin || isFriend || isSelf
    ? await sql<{ id: string; name: string; avatarUrl: string | null; deletedAt: Date | null }[]>`
        select u.id, u.name, u.avatar_url as "avatarUrl", u.deleted_at as "deletedAt"
        from friendships f
        join users u on u.id = case when f.user_low = ${targetId} then f.user_high else f.user_low end
        where f.status = 'accepted' and (f.user_low = ${targetId} or f.user_high = ${targetId})
        order by u.name limit 200
      `
    : [];

  const profile: Profile = {
    user: publicUser(target as UserRow),
    isFriend,
    friendListVisible: target.friendListVisible,
    friendRequest: pending
      ? { id: `${low}:${high}`, direction: pending.requestedBy === user.id ? "outgoing" : "incoming" }
      : null,
    friends:
      isAdmin || (target.friendListVisible && (isFriend || isSelf))
        ? friends.map((friend) => publicUser(friend as UserRow))
        : undefined,
    recipes: await toSummaries(recipeRows.map(mapFlat), user.id),
    variations: await toSummaries(variationRows.map(mapFlat), user.id),
  };
  return ok(c, profile);
});

/* ------------------------------------------------------------- private link check */

social.post("/links/check", async (c) => {
  const user = c.get("user");
  const input = await body(c, z.object({ recipeId: z.string().uuid(), token: z.string().min(10) }));
  const row = await requireRecipeRow(input.recipeId);
  const access = await accessForRecipe(user.id, row, input.token);
  if (!access.view) throw forbidden();
  return ok(c, { recipeId: row.id, canComment: access.comment, canEdit: access.edit });
});

void linkToken;
