import { db } from "@rezeptor/db";
import { deleteObject } from "./media";
import { bumpSearchCache } from "./search-cache";

/** A deleted recipe stays restorable for this many days. */
export const TRASH_RETENTION_DAYS = 7;

const PURGE_INTERVAL_MS = 60 * 60 * 1000;
let lastPurge = 0;
let purgeRun: Promise<number> | null = null;

/**
 * Hard-delete recipes whose retention has expired, with their images.
 * Runs at most once an hour per server process, and never twice at once.
 */
export function purgeExpiredRecipes(): Promise<number> {
  if (Date.now() - lastPurge < PURGE_INTERVAL_MS) return Promise.resolve(0);
  if (purgeRun) return purgeRun;
  purgeRun = runPurge()
    .catch((error: unknown) => {
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "trash_purge_failed",
          reason: (error as Error).message,
        }),
      );
      // Retry in five minutes, not on every list request.
      lastPurge = Date.now() - PURGE_INTERVAL_MS + 5 * 60_000;
      return 0;
    })
    .finally(() => {
      purgeRun = null;
    });
  return purgeRun;
}

async function runPurge(): Promise<number> {
  const sql = db();
  const expired = await sql<{ id: string }[]>`
    select id from recipes
    where deleted_at is not null
      and deleted_at < now() - make_interval(days => ${TRASH_RETENTION_DAYS})
  `;
  if (expired.length === 0) {
    lastPurge = Date.now();
    return 0;
  }

  const ids = expired.map((row) => row.id);
  const keys = await sql<{ key: string }[]>`
    select r2_key as key from images where recipe_id = any(${ids}::uuid[])
  `;
  await sql`delete from recipes where id = any(${ids}::uuid[])`;
  bumpSearchCache();
  await Promise.allSettled(keys.map((row) => deleteObject(row.key)));
  lastPurge = Date.now();
  return ids.length;
}
