import type { MiddlewareHandler } from "hono";
import type { ThemeChoice } from "@rezeptor/contracts";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "@rezeptor/db";
import { env } from "./env";
import { notMember, unauthenticated } from "./errors";
import { cachedUser, rememberUser } from "./user-cache";

export type LocalUser = {
  id: string;
  platformSub: string;
  email: string | null;
  name: string;
  firstName: string;
  lastName: string;
  role: "member" | "admin" | "owner";
  avatarUrl: string | null;
  friendListVisible: boolean;
  cookingView: "steps" | "overview";
  tutorialDone: boolean;
  theme: ThemeChoice | null;
  deletedAt: string | null;
};

export type TokenClaims = {
  sub: string;
  email?: string;
  name?: string;
  role?: string;
  projects?: string[];
  iss?: string;
  aud?: string | string[];
};

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
function keySet(): ReturnType<typeof createRemoteJWKSet> {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(env.jwksUrl), {
      cacheMaxAge: 60 * 60 * 1000,
      cooldownDuration: 30_000,
    });
  }
  return jwks;
}

/**
 * Dev only: `dev:<sub>:<email>:<name>`. Never enabled in production.
 * A fifth part `none` leaves the grant out, so the invite path can be tested.
 */
function devClaims(token: string): TokenClaims | null {
  if (!env.devAuth || env.production) return null;
  if (!token.startsWith("dev:")) return null;
  const [, sub, email, name, grant] = token.split(":");
  if (!sub) return null;
  return {
    sub,
    email: email || `${sub}@local`,
    name: name || sub,
    role: "member",
    projects: grant === "none" ? [] : [env.audience],
  };
}

export async function verifyToken(token: string): Promise<TokenClaims> {
  const dev = devClaims(token);
  if (dev) return dev;
  try {
    const { payload } = await jwtVerify(token, keySet(), {
      audience: env.audience,
      ...(env.issuer ? { issuer: env.issuer } : {}),
      clockTolerance: 10,
    });
    if (!payload.sub) throw new Error("missing sub");
    return {
      sub: String(payload.sub),
      email: typeof payload.email === "string" ? payload.email : undefined,
      name: typeof payload.name === "string" ? payload.name : undefined,
      role: typeof payload.role === "string" ? payload.role : undefined,
      projects: Array.isArray(payload.projects) ? payload.projects.map(String) : [],
      iss: typeof payload.iss === "string" ? payload.iss : undefined,
      aud: payload.aud as string | string[] | undefined,
    };
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", message: "token_rejected", reason: (error as Error).message }));
    throw unauthenticated();
  }
}

export function hasGrant(claims: TokenClaims): boolean {
  const role = claims.role ?? "member";
  if (role === "owner" || role === "admin") return true;
  return (claims.projects ?? []).includes(env.audience);
}

/**
 * An invite grant is a second door next to the platform grant. The code lives
 * in this app, so the answer is a database row, not a token claim. A short
 * cache keeps a granted member from paying one query per request.
 */
const INVITE_TTL_MS = 60_000;
const inviteCache = new Map<string, { allowed: boolean; at: number }>();

export async function hasInviteGrant(sub: string): Promise<boolean> {
  const hit = inviteCache.get(sub);
  if (hit && Date.now() - hit.at < INVITE_TTL_MS) return hit.allowed;
  const rows = await db()`
    select 1 from access_grants where platform_sub = ${sub} and revoked_at is null limit 1
  `;
  const allowed = rows.length > 0;
  inviteCache.set(sub, { allowed, at: Date.now() });
  return allowed;
}

/** Drop the cached answer after a grant or a revoke. */
export function forgetInviteGrant(sub: string): void {
  inviteCache.delete(sub);
}

export async function upsertUser(claims: TokenClaims): Promise<LocalUser> {
  const sql = db();
  const role = claims.role === "owner" || claims.role === "admin" ? claims.role : "member";
  /* The platform handle is never a display name. A new account starts empty
     and the name screen fills it in on first open. */
  const rows = await sql<LocalUser[]>`
    insert into users (platform_sub, email, name, role)
    values (${claims.sub}, ${claims.email ?? null}, '', ${role})
    on conflict (platform_sub) do update
      set email = case
            when users.deleted_at is null then coalesce(excluded.email, users.email)
            else users.email
          end,
          role = case
            when users.deleted_at is not null then users.role
            when excluded.role in ('owner','admin') then excluded.role
            else users.role
          end
    returning id,
              platform_sub as "platformSub",
              email,
              name,
              first_name as "firstName",
              last_name as "lastName",
              role,
              avatar_url as "avatarUrl",
              friend_list_visible as "friendListVisible",
              cooking_view as "cookingView",
              (tutorial_done_at is not null) as "tutorialDone",
              theme,
              deleted_at as "deletedAt"
  `;
  const user = rows[0];
  if (!user) throw new Error("user upsert failed");
  return user;
}

export const requireUser: MiddlewareHandler = async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw unauthenticated();
  const claims = await verifyToken(token);
  if (!hasGrant(claims) && !(await hasInviteGrant(claims.sub))) throw notMember();
  const cached = cachedUser(claims.sub);
  if (cached) {
    if (cached.deletedAt) throw notMember();
    c.set("user", cached);
    c.set("claims", claims);
    await next();
    return;
  }
  const user = await upsertUser(claims);
  if (user.deletedAt) throw notMember();
  rememberUser(claims.sub, user);
  c.set("user", user);
  c.set("claims", claims);
  await next();
};

/** Dev token for tests and local work. */
export function devToken(sub = "dev-user", email = "dev@local", name = "Dev"): string {
  return `dev:${sub}:${email}:${name}`;
}
