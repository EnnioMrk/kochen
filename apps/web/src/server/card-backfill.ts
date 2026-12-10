import { db } from "@rezeptor/db";
import { ensureCard } from "./media-cards";

/** Idle wait when every stored photo already has a card copy. */
const IDLE_MS = 30_000;
/** Short wait between two photos, so the server stays free for requests. */
const BUSY_MS = 400;
/** A missing source must not block the queue. One process remembers failures. */
const FAILED_LIMIT = 500;

/**
 * Build the card copies of photos that were uploaded before the card column
 * existed. The loop is additive: it reads a source object, writes a new
 * object, and fills `images.card_key`. It never deletes or replaces a source.
 */
export function startCardBackfill(): void {
  const failed = new Set<string>();
  let done = 0;

  const tick = async (): Promise<void> => {
    let delay = IDLE_MS;
    try {
      const rows = await db()<{ id: string; key: string }[]>`
        select id, r2_key as key from images
        where card_key is null and r2_key is not null
        order by created_at asc
        limit 100
      `;
      const row = rows.find((item) => !failed.has(item.key));
      if (row) {
        try {
          const cardKey = await ensureCard(row.key);
          await db()`update images set card_key = ${cardKey} where id = ${row.id} and card_key is null`;
          done += 1;
          if (done % 20 === 0) {
            console.log(JSON.stringify({ level: "info", message: "card_backfill", done }));
          }
          delay = BUSY_MS;
        } catch (error) {
          failed.add(row.key);
          if (failed.size <= FAILED_LIMIT) {
            console.warn(
              JSON.stringify({
                level: "warn",
                message: "card_backfill_failed",
                key: row.key,
                reason: (error as Error).message,
              }),
            );
          }
          delay = 2_000;
        }
      }
    } catch (error) {
      delay = 60_000;
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "card_backfill_db",
          reason: (error as Error).message,
        }),
      );
    }
    setTimeout(() => void tick(), delay);
  };

  // The server answers first. The backfill starts after the process is warm.
  setTimeout(() => void tick(), 5_000);
  console.log(JSON.stringify({ level: "info", message: "card_backfill_started" }));
}
