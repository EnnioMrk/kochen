/**
 * Announce that members can now hand out access with a link or code.
 *
 * The deploy calls the same function through the admin API. This script is the
 * local and recovery path:
 *   DATABASE_URL=... bun run scripts/announce-access-invites.ts
 *
 * The dedupe key makes a second run a no-op.
 */
import { closeDb, db } from "../packages/db/src/index";
import { announceAccessInvites } from "../apps/web/src/server/announcement";

async function main(): Promise<void> {
  const sent = await announceAccessInvites(db());
  console.log(`announcement sent to ${sent} accounts`);
  await closeDb();
}

main().catch(async (error) => {
  console.error(error);
  await closeDb().catch(() => {});
  process.exit(1);
});
