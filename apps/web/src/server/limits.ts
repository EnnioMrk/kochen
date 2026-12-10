import { DEFAULT_LIMITS, Limits } from "@rezeptor/contracts";
import { db } from "@rezeptor/db";

/** The admin limits, or the shipped defaults when the row is missing or bad. */
export async function currentLimits(): Promise<Limits> {
  const sql = db();
  const rows = await sql<{ value: unknown }[]>`select value from app_settings where key = 'limits'`;
  const parsed = Limits.safeParse(rows[0]?.value ?? DEFAULT_LIMITS);
  return parsed.success ? parsed.data : DEFAULT_LIMITS;
}
