import { tx } from "@rezeptor/db";
import { logger } from "../config";
import type { JobRow } from "../queue";

/**
 * How recently the member must have looked at the import for it to count as
 * open. The review page polls every two seconds, so an open page is far inside
 * this window. A backgrounded tab stops polling, and then the window closes.
 */
export const VIEWING_WINDOW_S = 10;

/** True when the member watched this exact job moments before it finished. */
export function isBeingViewed(viewedAt: Date | string | null, now: Date, windowS = VIEWING_WINDOW_S): boolean {
  if (!viewedAt) return false;
  const seen = new Date(viewedAt).getTime();
  if (!Number.isFinite(seen)) return false;
  const age = now.getTime() - seen;
  return age >= 0 && age <= windowS * 1000;
}

/**
 * The capture may finish long after the member closed the app. Record it in
 * the bell list and queue a push, so the result is not missed.
 *
 * The opposite is just as wrong: a member who sits on the review page watches
 * the result arrive, and a notification for that exact import is noise. The
 * page's poll stamps `viewed_at`, so a fresh stamp means the page is open.
 *
 * A notification failure must never undo a finished import.
 */
export async function notifyImportReady(job: JobRow, title: string | null): Promise<void> {
  if (!job.userId) return;
  const payload = { jobId: job.id, title: title ?? null };
  try {
    const skipped = await tx(async (sql) => {
      const read = await sql<{ viewedAt: Date | null; now: Date }[]>`
        select viewed_at as "viewedAt", now() as "now" from jobs where id = ${job.id}
      `;
      if (isBeingViewed(read[0]?.viewedAt ?? null, read[0]?.now ?? new Date())) return true;

      await sql`
        insert into notifications (user_id, kind, payload, dedupe_key)
        values (${job.userId}, 'import_ready',
                ${sql.json(payload as never)}, ${`import:${job.id}`})
        on conflict do nothing
      `;
      const setting = await sql<{ value: boolean }[]>`
        select coalesce((value->>'push')::boolean, true) as value
        from app_settings where key = ${`user:${job.userId}`}
      `;
      if (!(setting[0]?.value ?? true)) return false;
      await sql`
        insert into jobs (user_id, kind, payload, state)
        values (${job.userId}, 'push',
                ${sql.json({ notification: { kind: "import_ready", payload } } as never)}, 'queued')
      `;
      return false;
    });
    if (skipped) {
      logger.info({ jobId: job.id }, "import_notify_skipped_viewing");
    }
  } catch (error) {
    logger.warn(
      { jobId: job.id, err: error instanceof Error ? error.message : String(error) },
      "import_notify_failed",
    );
  }
}
