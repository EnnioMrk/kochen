import { Hono } from "hono";
import { z } from "zod";
import { sealSecret, openSecret } from "@rezeptor/core";
import { db } from "@rezeptor/db";
import type { AppEnv } from "../types";
import {
  forgetInviteGrant,
  hasGrant,
  requireUser,
  verifyToken,
  type TokenClaims,
} from "../auth";
import { invalid, notFound, ok, unauthenticated } from "../errors";
import { rateLimit } from "../ai";
import { INVITE_CODE_LENGTH, newInviteCode, normalizeInviteCode } from "../access-invite-code";
import { sha256hex } from "../crypto";
import { body, idParam } from "../validate";
import { env } from "../env";

/**
 * Access invites.
 *
 * A member makes a link and a short code. A signed-in person without the
 * platform grant opens the link, the app records the grant in access_grants,
 * and the next request passes `requireUser`. The code is single use and eight
 * characters long, so it is also easy to read out loud.
 */

function inviteUrl(code: string): string {
  return new URL(`/e/${code}`, env.appOrigin).toString();
}

function bearer(c: { req: { header: (name: string) => string | undefined } }): string {
  const header = c.req.header("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function clientIp(c: { req: { header: (name: string) => string | undefined } }): string {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

type InviteRow = {
  id: string;
  creatorId: string;
  creatorSub: string;
  usedAt: Date | null;
  usedBySub: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
};

/** The invite that needs no grant yet. Redeem is the only open route. */
export const accessInviteOpen = new Hono<AppEnv>();

accessInviteOpen.post("/redeem", async (c) => {
  rateLimit(`access-invite-redeem:${clientIp(c)}`, 20, 60_000);

  const token = bearer(c);
  if (!token) throw unauthenticated();
  const claims: TokenClaims = await verifyToken(token);

  const input = await body(c, z.object({ code: z.string().min(4).max(80) }));
  const normalized = normalizeInviteCode(input.code);
  if (normalized.length !== INVITE_CODE_LENGTH) throw invalid("invite_code");
  const hash = await sha256hex(normalized);
  const sql = db();

  /* A platform grant is the first door. Do not spend a code for someone who
     already walks through it. */
  if (hasGrant(claims)) return ok(c, { granted: true, alreadyMember: true });

  const rows = await sql<InviteRow[]>`
    select i.id,
           i.creator_id as "creatorId",
           u.platform_sub as "creatorSub",
           i.used_at as "usedAt",
           i.used_by_sub as "usedBySub",
           i.expires_at as "expiresAt",
           i.revoked_at as "revokedAt"
    from access_invites i
    join users u on u.id = i.creator_id
    where i.code_hash = ${hash}
    limit 1
  `;
  const invite = rows[0];
  if (!invite) throw notFound();
  if (invite.creatorSub === claims.sub) throw invalid("self_invite");

  const existing = await sql`
    select 1 from access_grants where platform_sub = ${claims.sub} and revoked_at is null limit 1
  `;
  if (existing.length > 0) return ok(c, { granted: true, alreadyMember: true });

  if (invite.usedAt || invite.revokedAt || invite.expiresAt.getTime() <= Date.now()) throw notFound();

  const granted = await sql.begin(async (tx) => {
    const reserved = await tx`
      update access_invites
      set used_at = now(), used_by_sub = ${claims.sub}, used_by_email = ${claims.email ?? null}
      where id = ${invite.id}
        and used_at is null
        and revoked_at is null
        and expires_at > now()
      returning id
    `;
    if (!reserved[0]) return false;
    await tx`
      insert into access_grants (platform_sub, email, invite_id, granted_by)
      values (${claims.sub}, ${claims.email ?? null}, ${invite.id}, ${invite.creatorId})
      on conflict (platform_sub) do update
        set email = coalesce(excluded.email, access_grants.email),
            invite_id = excluded.invite_id,
            granted_by = excluded.granted_by,
            revoked_at = null,
            created_at = now()
    `;
    return true;
  });

  if (!granted) throw notFound();
  forgetInviteGrant(claims.sub);
  return ok(c, { granted: true }, 201);
});

/** Everything below needs a member: make, read and withdraw own codes. */
export const accessInvites = new Hono<AppEnv>();

accessInvites.get("/", requireUser, async (c) => {
  const user = c.get("user");
  const sql = db();
  const rows = await sql<{ id: string; codeSealed: string; expiresAt: Date }[]>`
    select id, code_sealed as "codeSealed", expires_at as "expiresAt"
    from access_invites
    where creator_id = ${user.id}
      and used_at is null
      and revoked_at is null
      and expires_at > now()
    order by created_at desc
    limit 1
  `;
  const row = rows[0];
  if (!row) return ok(c, null);
  const code = await openSecret(row.codeSealed);
  if (!code) return ok(c, null);
  return ok(c, {
    id: row.id,
    code,
    url: inviteUrl(code),
    expiresAt: row.expiresAt.toISOString(),
  });
});

accessInvites.post("/", requireUser, async (c) => {
  const user = c.get("user");
  rateLimit(`access-invite-create:${user.id}`, 10, 24 * 3600 * 1000);
  const sql = db();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);

  /* One live code per member. A new code replaces the old one, so the screen
     never hides a code that still works. */
  await sql`
    update access_invites
    set revoked_at = now()
    where creator_id = ${user.id}
      and used_at is null
      and revoked_at is null
      and expires_at > now()
  `;

  /* A unique clash is rare, but a retry is cheaper than a failed button. */
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const code = newInviteCode();
    const hash = await sha256hex(normalizeInviteCode(code));
    const sealed = await sealSecret(code);
    try {
      const rows = await sql<{ id: string }[]>`
        insert into access_invites (creator_id, code_hash, code_sealed, expires_at)
        values (${user.id}, ${hash}, ${sealed}, ${expiresAt})
        returning id
      `;
      const row = rows[0];
      if (!row) break;
      return ok(c, { id: row.id, code, url: inviteUrl(code), expiresAt: expiresAt.toISOString() }, 201);
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
    }
  }
  throw new Error("invite_code_failed");
});

accessInvites.delete("/:id", requireUser, async (c) => {
  const user = c.get("user");
  const sql = db();
  const rows = await sql<{ id: string }[]>`
    update access_invites
    set revoked_at = now()
    where id = ${idParam(c)}
      and creator_id = ${user.id}
      and used_at is null
      and revoked_at is null
    returning id
  `;
  if (!rows[0]) throw notFound();
  return ok(c, { revoked: true });
});
