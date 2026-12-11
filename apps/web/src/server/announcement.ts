import type { Db } from "@rezeptor/db";
import { notify } from "./notify";

/** One key per announcement, so a second run reaches nobody twice. */
export const ACCESS_INVITE_ANNOUNCEMENT_KEY = "access-invite-announcement-2026-12";

const payload = {
  title: "Du kannst jetzt Zugang teilen",
  body: "Neue Funktion: Lade Freunde mit einem Link oder Code ein. Wer ihn öffnet, ist sofort dabei.",
  path: "/einladen",
};

/**
 * Bell entry and push for every account that has not seen this announcement.
 * Returns how many accounts got it.
 */
export async function announceAccessInvites(sql: Db): Promise<number> {
  const users = await sql<{ id: string }[]>`
    select u.id
    from users u
    where u.deleted_at is null
      and not exists (
        select 1 from notifications n
        where n.user_id = u.id and n.dedupe_key = ${ACCESS_INVITE_ANNOUNCEMENT_KEY}
      )
  `;

  for (const user of users) {
    await sql.begin(async (tx) => {
      await notify(tx as never, user.id, "access_invite", payload, ACCESS_INVITE_ANNOUNCEMENT_KEY);
    });
  }
  return users.length;
}
