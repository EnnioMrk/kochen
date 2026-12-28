import type { LogEntry } from "@rezeptor/contracts";

/**
 * Filters of the operator log. The builder owns the SQL text and the values,
 * so the admin route only parses the query string and runs one statement.
 */

const LEVELS = ["warn", "error", "fatal"] as const;
const SOURCES = ["web", "worker"] as const;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 40;
const MAX_SEARCH = 100;

export type LogFilters = {
  level: string | null;
  source: string | null;
  q: string;
  before: number | null;
  limit: number;
};

export type LogRow = {
  id: string | number;
  createdAt: Date | string;
  level: string;
  source: string;
  code: string | null;
  ref: string | null;
  message: string;
  path: string | null;
  method: string | null;
  jobId: string | null;
  jobState: string | null;
  userName: string | null;
  detail: unknown;
};

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

export function parseLogFilters(query: Record<string, string | undefined>): LogFilters {
  const rawBefore = Number(query.before);
  const before = Number.isSafeInteger(rawBefore) && rawBefore > 0 ? rawBefore : null;
  const rawLimit = Number(query.limit);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  return {
    level: oneOf(query.level, LEVELS),
    source: oneOf(query.source, SOURCES),
    q: (query.q ?? "").trim().slice(0, MAX_SEARCH),
    before,
    limit,
  };
}

export function buildLogQuery(filters: LogFilters): {
  text: string;
  values: Array<string | number>;
} {
  const values: Array<string | number> = [];
  const add = (value: string | number): string => {
    values.push(value);
    return `$${values.length}`;
  };

  const conditions: string[] = [];
  if (filters.level) conditions.push(`l.level = ${add(filters.level)}`);
  if (filters.source) conditions.push(`l.source = ${add(filters.source)}`);
  if (filters.q) {
    // Escape the LIKE wildcards so a search for "100%" stays one term.
    const like = add(`%${filters.q.replace(/[\\%_]/g, "\\$&")}%`);
    conditions.push(
      `(l.message ilike ${like} or coalesce(l.code, '') ilike ${like} or coalesce(l.ref, '') ilike ${like} or coalesce(l.path, '') ilike ${like})`,
    );
  }
  if (filters.before !== null) conditions.push(`l.id < ${add(filters.before)}`);

  // One row extra tells the route that an older page exists.
  const limit = add(filters.limit + 1);
  const where = conditions.length > 0 ? `where ${conditions.join(" and ")}` : "";

  return {
    text: `
      select l.id::text as id,
             l.created_at as "createdAt",
             l.level,
             l.source,
             l.code,
             l.ref,
             l.message,
             l.path,
             l.method,
             l.job_id as "jobId",
             j.state as "jobState",
             u.name as "userName",
             l.detail
      from app_logs l
      left join users u on u.id = l.user_id
      left join jobs j on j.id = l.job_id
      ${where}
      order by l.id desc
      limit ${limit}
    `,
    values,
  };
}

export function toLogEntry(row: LogRow): LogEntry {
  return {
    id: Number(row.id),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    level: row.level,
    source: row.source,
    code: row.code,
    ref: row.ref,
    message: row.message,
    path: row.path,
    method: row.method,
    jobId: row.jobId,
    jobState: row.jobState ?? null,
    userName: row.userName,
    detail: row.detail ?? null,
  };
}
