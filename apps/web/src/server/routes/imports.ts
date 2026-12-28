import { Hono } from "hono";
import { z } from "zod";
import {
  ImportEstimate,
  ImportInput,
  ImportStep,
  ImportTimings,
  PresignInput,
  RecipeInput,
  type ImportStepStatus,
} from "@rezeptor/contracts";
import { db } from "@rezeptor/db";
import { importSource } from "@rezeptor/core";
import { requireUser } from "../auth";
import { forbidden, invalid, limitExceeded, notFound, ok } from "../errors";
import { currentLimits } from "../limits";
import { presignPut, mediaKey, signedGet, deleteObject } from "../media";
import { createRecipe } from "../recipe-write";
import { requireVisible } from "../repo";
import { toSummary } from "../serializers";
import { requireRecipeRow } from "../repo";
import type { AppEnv } from "../types";
import { body, idParam } from "../validate";

export const imports = new Hono<AppEnv>();
imports.use("*", requireUser);

const MB = 1024 * 1024;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif"];
const AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/webm", "audio/ogg", "video/mp4", "video/quicktime", "video/webm"];

/** Types a browser reports when it does not know the real type. */
const GENERIC_TYPES = ["", "application/octet-stream", "binary/octet-stream", "application/x-unknown"];

/** Extension to MIME type, used when the browser sends no usable type. */
const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", gif: "image/gif", pdf: "application/pdf",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac",
};

/**
 * The type the browser declares is often "image/jpg", generic, or carries
 * codec parameters ("audio/webm;codecs=opus"). Sign and check the same type
 * the file really has.
 */
export function normalizeContentType(contentType: string, filename: string): string {
  const declared = (contentType.trim().toLowerCase().split(";")[0] ?? "").trim();
  const normalized = declared === "image/jpg" || declared === "image/pjpeg" ? "image/jpeg" : declared;
  if (!GENERIC_TYPES.includes(normalized)) return normalized;
  const extension = /\.([a-zA-Z0-9]{1,8})$/.exec(filename.trim())?.[1]?.toLowerCase() ?? "";
  return EXTENSION_TYPES[extension] ?? "application/octet-stream";
}

imports.get("/limits", async (c) => ok(c, await currentLimits()));

/* ------------------------------------------------- measured import times */

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const even = sorted.length % 2 === 0;
  const value = even ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
  return Math.round(Math.max(0, value));
}

/**
 * The bar on the review page moves at the speed this member's finished
 * imports actually had. Per-kind medians first, all kinds as the fallback.
 */
async function stepEstimate(userId: string, kind: string): Promise<ImportEstimate> {
  const sql = db();
  const read = async (onlyKind: boolean) =>
    sql<{ timings: unknown }[]>`
      select payload->'timings' as timings
      from jobs
      where user_id = ${userId}
        and state in ('needs_review', 'done')
        and payload->'timings' is not null
        and (${onlyKind} = false or kind = ${kind})
      order by created_at desc
      limit 30
    `;

  let rows = await read(true);
  if (rows.length === 0) rows = await read(false);

  const samples = rows
    .map((row) => ImportTimings.safeParse(row.timings))
    .filter((result) => result.success)
    .map((result) => result.data);

  const values = (key: keyof ImportTimings) =>
    samples.flatMap((sample) => (typeof sample[key] === "number" ? [sample[key] as number] : []));

  return {
    waitMs: median(values("waitMs")),
    fetchMs: median(values("fetchMs")),
    normalizeMs: median(values("normalizeMs")),
    understandMs: median(values("understandMs")),
    sampleSize: samples.length,
  };
}

/** The live step report the worker writes into the job payload. */
const StepTrack = z.object({
  plan: z.array(z.string()).default([]),
  current: z.string().nullable().default(null),
  /** Epoch milliseconds on the server clock. */
  startedAt: z.number().nonnegative().nullable().default(null),
  done: z.record(z.string(), z.number().nonnegative()).default({}),
  skipped: z.array(z.string()).default([]),
});

/**
 * Average time per named step in this member's finished imports. The bar
 * gives each step a share of its length in proportion to these numbers.
 *
 * The same source first: an Instagram post and a recipe page keep separate
 * speeds. When that source has no history yet, the same kind answers, and
 * then every finished import.
 */
export type StepHistoryRow = { kind: string | null; url: string | null; steps: unknown };

/**
 * The finished runs whose step times should steer this import: the same
 * source first, then the same kind, then every finished run.
 */
export function pickStepHistory(
  rows: StepHistoryRow[],
  kind: string,
  url: string | null,
): StepHistoryRow[] {
  const source = importSource(kind, url);
  const sameSource = rows.filter(
    (row) => importSource(row.kind ?? kind, row.url) === source,
  );
  if (sameSource.length > 0) return sameSource;
  const sameKind = rows.filter((row) => (row.kind ?? kind) === kind);
  return sameKind.length > 0 ? sameKind : rows;
}

async function stepAverages(
  userId: string,
  kind: string,
  url: string | null,
): Promise<Record<string, number>> {
  const sql = db();
  const rows = await sql<StepHistoryRow[]>`
    select payload->>'kind' as kind,
           payload->>'url' as url,
           payload->'timings'->'steps' as steps
    from jobs
    where user_id = ${userId}
      and state in ('needs_review', 'done')
      and payload->'timings'->'steps' is not null
    order by created_at desc
    limit 60
  `;

  const chosen = pickStepHistory(rows, kind, url);

  const totals = new Map<string, { sum: number; count: number }>();
  for (const row of chosen) {
    if (!row.steps || typeof row.steps !== "object") continue;
    for (const [id, value] of Object.entries(row.steps as Record<string, unknown>)) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
      const entry = totals.get(id) ?? { sum: 0, count: 0 };
      entry.sum += value;
      entry.count += 1;
      totals.set(id, entry);
    }
  }
  return Object.fromEntries(
    [...totals].map(([id, entry]) => [id, Math.round(entry.sum / entry.count)]),
  );
}

const ACTIVE = ["queued", "fetching", "normalizing", "understanding"];

/**
 * Named steps for the review page, in order, with what this run measured and
 * what past runs averaged. The queue is always the first step.
 */
export function buildSteps(
  state: string,
  position: number | null,
  track: z.infer<typeof StepTrack> | null,
  timings: ImportTimings | null,
  estimate: ImportEstimate | null,
  averages: Record<string, number>,
  createdAt: Date,
): { steps: ImportStep[]; stepStartedAt: string | null } {
  const finished = state === "needs_review" || state === "done";
  const failed = state === "failed";
  const step = (id: string, status: ImportStepStatus, ms: number | null): ImportStep => ({
    id,
    status,
    ms,
    averageMs: averages[id] ?? null,
  });

  if (!track || track.plan.length === 0) {
    // A job from before the step report. Fall back to the four worker states.
    const currentIndex =
      state === "queued" ? 0 : state === "fetching" ? 1 : state === "normalizing" ? 2 : state === "understanding" ? 3 : -1;
    const measured: Record<string, number | null> = {
      queue: timings?.waitMs ?? null,
      fetch: timings?.fetchMs ?? null,
      normalize: timings?.normalizeMs ?? null,
      understand: timings?.understandMs ?? null,
    };
    const steps = ["queue", "fetch", "normalize", "understand"].map((id, index): ImportStep => {
      const status: ImportStepStatus =
        currentIndex === -1
          ? finished
            ? "done"
            : "pending"
          : index < currentIndex
            ? "done"
            : index === currentIndex
              ? "current"
              : "pending";
      return step(id, status, status === "done" ? measured[id] ?? null : null);
    });
    return { steps, stepStartedAt: state === "queued" ? createdAt.toISOString() : null };
  }

  const queueAverageBase = averages.queue ?? estimate?.waitMs ?? null;
  const queueAverage =
    queueAverageBase === null ? null : Math.round(queueAverageBase * (1 + Math.max(0, position ?? 0)));
  const queue: ImportStep = {
    ...step("queue", state === "queued" ? "current" : "done", state === "queued" ? null : timings?.waitMs ?? null),
    averageMs: queueAverage,
  };

  const steps = track.plan.map((id): ImportStep => {
    if (finished || failed) {
      return id in track.done
        ? step(id, "done", track.done[id] ?? null)
        : step(id, "skipped", null);
    }
    if (id === track.current) return step(id, "current", track.done[id] ?? null);
    if (id in track.done) return step(id, "done", track.done[id] ?? null);
    if (track.skipped.includes(id)) return step(id, "skipped", null);
    return step(id, "pending", null);
  });

  const stepStartedAt =
    track.current && track.startedAt
      ? new Date(track.startedAt).toISOString()
      : state === "queued"
        ? createdAt.toISOString()
        : null;

  return { steps: [queue, ...steps], stepStartedAt };
}

imports.post("/uploads/presign", async (c) => {
  const user = c.get("user");
  const input = await body(c, PresignInput);
  const limits = await currentLimits();

  if (input.kind === "photo" && input.files.length > limits.maxPhotos) {
    throw limitExceeded({ limit: "maxPhotos", allowed: limits.maxPhotos, actual: input.files.length });
  }
  const total = input.files.reduce((sum, file) => sum + file.size, 0);
  if (total > limits.maxTotalMb * MB) {
    throw limitExceeded({ limit: "maxTotalMb", allowed: limits.maxTotalMb, actual: Math.ceil(total / MB) });
  }
  for (const file of input.files) {
    if (file.size > limits.maxPhotoMb * MB) {
      throw limitExceeded({ limit: "maxPhotoMb", allowed: limits.maxPhotoMb, actual: Math.ceil(file.size / MB) });
    }
    const contentType = normalizeContentType(file.contentType, file.filename);
    if (input.kind === "photo" && !IMAGE_TYPES.includes(contentType)) {
      throw invalid(`unsupported_type:${contentType}`);
    }
    if ((input.kind === "video" || input.kind === "audio") && !AUDIO_TYPES.includes(contentType)) {
      throw invalid(`unsupported_type:${contentType}`);
    }
    if (input.kind === "pdf" && contentType !== "application/pdf") {
      throw invalid(`unsupported_type:${contentType}`);
    }
  }

  const files = await Promise.all(
    input.files.map(async (file) => {
      const key = mediaKey(`imports/${user.id}/${input.kind}`, file.filename);
      const contentType = normalizeContentType(file.contentType, file.filename);
      const uploadUrl = await presignPut(key, contentType, file.size);
      return { key, uploadUrl, headers: { "content-type": contentType } };
    }),
  );
  return ok(c, { files });
});

imports.post("/", async (c) => {
  const user = c.get("user");
  const input = await body(c, ImportInput);
  const limits = await currentLimits();
  const sql = db();

  if (input.kind === "link") {
    if (!input.url) throw invalid("url_missing");
    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch {
      throw invalid("url_invalid");
    }
    if (!["http:", "https:"].includes(parsed.protocol)) throw invalid("scheme_not_allowed");
  }
  if (input.kind === "text" && !input.text?.trim()) throw invalid("text_missing");
  const needsFile = input.kind === "photo" || input.kind === "pdf" || input.kind === "audio";
  if (needsFile && input.keys.length === 0) throw invalid("files_missing");
  if (input.kind === "video" && input.keys.length === 0 && !input.url) throw invalid("files_missing");
  if (input.kind === "photo" && input.keys.length > limits.maxPhotos) {
    throw limitExceeded({ limit: "maxPhotos", allowed: limits.maxPhotos, actual: input.keys.length });
  }

  const rows = await sql<{ id: string; createdAt: Date }[]>`
    insert into jobs (user_id, kind, payload, state)
    values (${user.id}, ${`import_${input.kind}`},
            ${sql.json({
              kind: input.kind,
              text: input.text ?? null,
              url: input.url ?? null,
              keys: input.keys,
            } as never)}, 'queued')
    returning id, created_at as "createdAt"
  `;
  const job = rows[0];
  if (!job) throw new Error("job_insert_failed");
  return ok(c, { id: job.id, kind: input.kind, state: "queued", position: 0, createdAt: job.createdAt.toISOString() }, 202);
});

imports.get("/:id", async (c) => {
  const user = c.get("user");
  const id = idParam(c);
  const sql = db();
  const rows = await sql<
    {
      id: string;
      kind: string;
      state: string;
      payload: Record<string, unknown>;
      progress: number;
      errorCode: string | null;
      errorMessage: string | null;
      createdAt: Date;
      updatedAt: Date;
    }[]
  >`
    select id, kind, state, payload, progress, error_code as "errorCode", last_error as "errorMessage",
           created_at as "createdAt", updated_at as "updatedAt"
    from jobs where id = ${id} and user_id = ${user.id}
  `;
  const job = rows[0];
  if (!job) throw notFound();
  // The review page polls this route, so a write here is the heartbeat that
  // says "this import is on screen right now". It costs one row by key.
  await sql`
    update jobs set viewed_at = now()
    where id = ${job.id} and (viewed_at is null or viewed_at < now() - interval '3 seconds')
  `;
  const earlier = await sql<{ count: number }[]>`
    select count(*)::int as count from jobs
    where user_id = ${user.id} and created_at < ${job.createdAt}
      and state in ('queued','fetching','normalizing','understanding')
  `;
  const payload = job.payload as {
    draft?: unknown;
    warnings?: unknown;
    asksForScreenshot?: unknown;
    sourceLang?: unknown;
    servingsEstimated?: unknown;
    signals?: unknown;
    captionWeak?: unknown;
    keys?: string[];
    timings?: unknown;
    track?: unknown;
    kind?: unknown;
    url?: unknown;
  };
  const timings = ImportTimings.safeParse(payload.timings);
  const timingsValue = timings.success ? timings.data : null;
  const active = ACTIVE.includes(job.state);
  const kind = typeof payload.kind === "string" ? payload.kind : job.kind.replace(/^import_/, "");
  const url = typeof payload.url === "string" ? payload.url : null;
  const source = importSource(kind, url);
  const estimate = active ? await stepEstimate(user.id, job.kind) : null;
  const track = StepTrack.safeParse(payload.track);
  const averages = active ? await stepAverages(user.id, kind, url) : {};
  const { steps, stepStartedAt } = buildSteps(
    job.state,
    job.state === "queued" ? (earlier[0]?.count ?? 0) : null,
    track.success ? track.data : null,
    timingsValue,
    estimate,
    averages,
    job.createdAt,
  );
  return ok(c, {
    id: job.id,
    kind: (kind as never),
    state: job.state,
    position: job.state === "queued" ? (earlier[0]?.count ?? 0) : null,
    progress: job.progress,
    timings: timingsValue,
    estimate,
    steps,
    source,
    stepStartedAt,
    serverNow: new Date().toISOString(),
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    draft: payload.draft ?? null,
    draftMeta: payload.draft
      ? {
          warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
          asksForScreenshot: Boolean(payload.asksForScreenshot),
          sourceLang: typeof payload.sourceLang === "string" ? payload.sourceLang : null,
          servingsEstimated: Boolean(payload.servingsEstimated),
          signals: Array.isArray(payload.signals)
            ? payload.signals.filter((signal): signal is string => typeof signal === "string")
            : [],
          captionWeak: Boolean(payload.captionWeak),
        }
      : null,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  });
});

imports.post("/:id/confirm", async (c) => {
  const user = c.get("user");
  const id = idParam(c);
  const input = await body(c, RecipeInput);
  const sql = db();
  const rows = await sql<{ kind: string; payload: { kind?: string; keys?: string[]; sourceKeys?: string[] }; state: string }[]>`
    select kind, payload, state from jobs where id = ${id} and user_id = ${user.id}
  `;
  const job = rows[0];
  if (!job) throw notFound();
  if (job.state === "done") throw invalid("already_confirmed");

  const imageKeys = job.payload.keys ?? [];
  const recipeId = await createRecipe(user.id, input, imageKeys);
  // Only a sound or video file is a working copy: the frames and the cover are
  // stored now, so the big original goes. A photo or a PDF stays as the source.
  const source = String(job.payload.kind ?? job.kind.replace(/^import_/, ""));
  if (source === "video" || source === "audio") {
    const keep = new Set(imageKeys);
    await Promise.all(
      (job.payload.sourceKeys ?? [])
        .filter((key) => !keep.has(key))
        .map((key) => deleteObject(key).catch(() => {})),
    );
  }
  await sql`update jobs set state = 'done', payload = payload || ${sql.json({ recipeId } as never)} where id = ${id}`;
  const row = await requireRecipeRow(recipeId);
  const summary = toSummary(row);
  return ok(c, { recipeId, recipe: summary }, 201);
});

imports.delete("/:id", async (c) => {
  const user = c.get("user");
  const id = idParam(c);
  const sql = db();
  const rows = await sql<{ payload: { keys?: string[] } }[]>`
    select payload from jobs where id = ${id} and user_id = ${user.id}
  `;
  const job = rows[0];
  if (!job) throw notFound();
  await Promise.all((job.payload.keys ?? []).map((key) => deleteObject(key)));
  // A failed job keeps its first real error_code; only a job without one
  // (waiting, ready draft or an earlier retry) becomes "cancelled".
  await sql`
    update jobs
    set state = 'failed',
        error_code = coalesce(error_code, 'cancelled')
    where id = ${id} and state <> 'done'
  `;
  return ok(c, { cancelled: true });
});

/* Generic job status: export PDF and other one-off jobs. */
export const jobs = new Hono<AppEnv>();
jobs.use("*", requireUser);

jobs.get("/:id", async (c) => {
  const user = c.get("user");
  const sql = db();
  const rows = await sql<
    { id: string; kind: string; state: string; errorCode: string | null; payload: { resultKey?: string }; progress: number }[]
  >`
    select id, kind, state, error_code as "errorCode", payload, progress
    from jobs where id = ${idParam(c)} and user_id = ${user.id}
  `;
  const job = rows[0];
  if (!job) throw notFound();
  const url = job.payload?.resultKey ? await signedGet(job.payload.resultKey) : null;
  return ok(c, {
    id: job.id,
    kind: job.kind,
    state: job.state,
    progress: job.progress,
    errorCode: job.errorCode,
    url,
  });
});

/* ------------------------------------------------------------ dev fallback */
import { env } from "../env";
import { readFile, writeFile, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";

const devDir = "/tmp/opencode/rezeptor-media";

export const devMedia = new Hono();

devMedia.put("/dev-upload/:key{.+}", async (c) => {
  if (env.r2Configured) throw forbidden();
  const key = decodeURIComponent(c.req.param("key") ?? "");
  if (!key || key.includes("..")) throw invalid("bad_key");
  const target = join(devDir, key.replace(/\//g, "_"));
  await mkdir(devDir, { recursive: true });
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  await writeFile(target, bytes);
  return ok(c, { stored: true });
});

devMedia.get("/dev-media/:key{.+}", async (c) => {
  if (env.r2Configured) throw forbidden();
  const key = decodeURIComponent(c.req.param("key") ?? "");
  if (!key || key.includes("..")) throw invalid("bad_key");
  try {
    const bytes = await readFile(join(devDir, key.replace(/\//g, "_")));
    c.header("content-type", "application/octet-stream");
    return c.body(bytes);
  } catch {
    throw notFound();
  }
});

void unlink;
