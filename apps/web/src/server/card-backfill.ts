import { db } from "@rezeptor/db";
import { ensureVariants } from "./media-cards";

/** Idle wait when every stored photo already has both copies. */
const IDLE_MS = 30_000;
/** Short wait between two photos, so the server stays free for requests. */
const BUSY_MS = 400;
/** A missing source must not block the queue. One process remembers failures. */
const FAILED_LIMIT = 500;

type Row = {
  id: string;
  key: string;
  cardKey: string | null;
  displayKey: string | null;
};

/**
 * Build the card and screen copies of photos that were uploaded before the
 * columns existed. The loop is additive: it reads a source object, writes new
 * objects, and fills `images.card_key` and `images.display_key`. It never
 * deletes or replaces a source.
 */
export function startImageBackfill(): void {
  const failed = new Set<string>();
  let done = 0;

  const tick = async (): Promise<void> => {
    let delay = IDLE_MS;
    try {
      const rows = await db()<Row[]>`
        select id, r2_key as key, card_key as "cardKey", display_key as "displayKey"
        from images
        where (card_key is null or display_key is null) and r2_key is not null
        order by created_at asc
        limit 100
      `;
      const row = rows.find((item) => !failed.has(item.key));
      if (row) {
        try {
          const made = await ensureVariants(row.key, {
            cardKey: row.cardKey,
            displayKey: row.displayKey,
          });
          const cardKey = row.cardKey ?? made.cardKey ?? null;
          const displayKey = row.displayKey ?? made.displayKey ?? null;
          await db()`
            update images
            set card_key = coalesce(card_key, ${cardKey}),
                display_key = coalesce(display_key, ${displayKey})
            where id = ${row.id}
          `;
          done += 1;
          if (done % 20 === 0) {
            console.log(JSON.stringify({ level: "info", message: "image_variants", done }));
          }
          delay = BUSY_MS;
        } catch (error) {
          failed.add(row.key);
          if (failed.size <= FAILED_LIMIT) {
            console.warn(
              JSON.stringify({
                level: "warn",
                message: "image_variants_failed",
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
          message: "image_variants_db",
          reason: (error as Error).message,
        }),
      );
    }
    setTimeout(() => void tick(), delay);
  };

  // The server answers first. The backfill starts after the process is warm.
  setTimeout(() => void tick(), 5_000);
  console.log(JSON.stringify({ level: "info", message: "image_backfill_started" }));
}
