import type { LocalUser } from "./auth";

/**
 * The account row for a verified token. Without this cache every API call
 * writes a row with `insert ... on conflict`. The TTL is short: a role change
 * or a second name change lands within half a minute.
 */
const TTL_MS = 30_000;
const MAX_ENTRIES = 5_000;

const entries = new Map<string, { user: LocalUser; at: number }>();

export function cachedUser(sub: string): LocalUser | null {
  const hit = entries.get(sub);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) {
    entries.delete(sub);
    return null;
  }
  return hit.user;
}

export function rememberUser(sub: string, user: LocalUser): void {
  const now = Date.now();
  for (const [key, hit] of entries) {
    if (now - hit.at > TTL_MS) entries.delete(key);
  }
  while (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  entries.set(sub, { user, at: now });
}

/** Drop one account after a write, so the next request reads the new row. */
export function forgetUser(sub: string): void {
  entries.delete(sub);
}
