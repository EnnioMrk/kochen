import postgres from "postgres";

export type Db = postgres.Sql<Record<string, unknown>>;

let instance: Db | null = null;

export function db(url = process.env.DATABASE_URL): Db {
  if (instance) return instance;
  if (!url) throw new Error("DATABASE_URL is not set");
  instance = postgres(url, {
    max: Number(process.env.DB_POOL ?? 10),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    // The floor under every query. A single heavy wish must not hold a
    // connection until the pool is empty.
    connection: { statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT ?? 15_000) },
    onnotice: () => {},
  });
  return instance;
}

export async function closeDb(): Promise<void> {
  if (instance) {
    await instance.end({ timeout: 5 });
    instance = null;
  }
}

/** Run a function in one transaction. */
export async function tx<T>(fn: (sql: postgres.TransactionSql<Record<string, unknown>>) => Promise<T>): Promise<T> {
  const result = await db().begin(async (sql) => fn(sql));
  return result as T;
}

export type LogInput = {
  level: "warn" | "error" | "fatal";
  source: "web" | "worker";
  message: string;
  code?: string | null;
  ref?: string | null;
  detail?: unknown;
  path?: string | null;
  method?: string | null;
  userId?: string | null;
  jobId?: string | null;
};

const LOG_MESSAGE_MAX = 4000;
const LOG_DETAIL_MAX = 8000;

/** Keep one text short, with a marker when it was cut. */
function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}… (gekürzt)` : value;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return JSON.stringify(String(value));
  }
}

/** JSONB value for the row, shortened when it is too long. */
function detailValue(detail: unknown): unknown | null {
  if (detail === undefined || detail === null) return null;
  const text = typeof detail === "string" ? detail : safeStringify(detail);
  if (!text) return null;
  if (text.length <= LOG_DETAIL_MAX) return detail;
  return { truncated: true, text: text.slice(0, LOG_DETAIL_MAX) };
}

/**
 * Write one row to the operator log.
 *
 * The call never throws: a log write must not break the request or the job
 * that it describes. One write in fifty also removes rows older than 90 days.
 */
export async function writeLog(input: LogInput): Promise<void> {
  try {
    const sql = db();
    const detail = detailValue(input.detail);
    await sql`
      insert into app_logs (level, source, code, ref, message, detail, path, method, user_id, job_id)
      values (
        ${input.level},
        ${input.source},
        ${input.code ?? null},
        ${input.ref ?? null},
        ${clip(input.message, LOG_MESSAGE_MAX)},
        ${detail === null ? null : sql.json(detail as never)},
        ${input.path ?? null},
        ${input.method ?? null},
        ${input.userId ?? null},
        ${input.jobId ?? null}
      )
    `;
    if (Math.random() < 0.02) {
      await sql`delete from app_logs where created_at < now() - interval '90 days'`;
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "log_write_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export type { postgres };
