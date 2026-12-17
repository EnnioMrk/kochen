import type { ImportSource, ImportStep } from "@rezeptor/contracts";

/** German label for every step id the worker reports. */
export const STEP_LABELS: Record<string, string> = {
  queue: "Warteschlange",
  fetch: "Seite laden",
  read: "Seite auswerten",
  translate: "Rezept übersetzen",
  meta: "Video prüfen",
  captions: "Untertitel lesen",
  audio: "Tonspur laden",
  sound: "Tonspur umwandeln",
  video: "Videospur laden",
  frames: "Bilder entnehmen",
  slides: "Karussell laden",
  cover: "Vorschaubild speichern",
  speech: "Sprache verschriften",
  photos: "Fotos laden",
  convert: "Fotos umwandeln",
  upload: "Vorschauen speichern",
  load: "Datei laden",
  pdf: "PDF-Seiten rendern",
  extract: "Rezept erkennen",
  save: "Entwurf prüfen",
  // Four states from imports that started before the step report.
  normalize: "Dateien vorbereiten",
  understand: "Rezept erkennen",
};

export function stepLabel(id: string): string {
  return STEP_LABELS[id] ?? id;
}

/** Where the import comes from, as the member reads it. */
export const SOURCE_LABELS: Record<ImportSource, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  website: "Webseite",
  "video-url": "Video-Link",
  "video-file": "Video",
  photo: "Fotos",
  pdf: "PDF",
  audio: "Sprachnotiz",
  text: "Text",
};

/**
 * First-run guesses in milliseconds, used until this member has measured
 * runs. Instagram and TikTok announce a post, fetch media and read speech,
 * so they take much longer than a recipe page. The guesses carry that
 * difference before any history exists.
 */
const BASE_STEP_MS: Record<string, number> = {
  queue: 2500,
  fetch: 2400,
  read: 700,
  meta: 4000,
  captions: 1500,
  audio: 9000,
  sound: 2500,
  video: 4000,
  frames: 3500,
  slides: 2500,
  cover: 800,
  speech: 11000,
  photos: 2000,
  convert: 2500,
  upload: 1200,
  load: 1500,
  pdf: 5000,
  extract: 12000,
  save: 400,
  normalize: 800,
  understand: 15000,
};

const SOURCE_STEP_MS: Partial<Record<ImportSource, Record<string, number>>> = {
  instagram: {
    meta: 5000,
    captions: 1500,
    audio: 15000,
    sound: 3000,
    video: 5000,
    frames: 6000,
    slides: 3000,
    cover: 1000,
    speech: 12000,
    extract: 14000,
    save: 500,
  },
  tiktok: {
    meta: 4500,
    audio: 12000,
    sound: 3000,
    video: 4000,
    frames: 5000,
    speech: 14000,
    extract: 14000,
  },
  youtube: {
    meta: 3500,
    audio: 7000,
    sound: 2500,
    video: 3000,
    frames: 4000,
    speech: 16000,
    extract: 15000,
  },
  website: {
    // Median page load of the 50 eval sites (468.5 ms, rounded), measured
    // per URL and saved in test/fixtures/import-eval/meta.json.
    fetch: 469,
    read: 700,
    extract: 11000,
    save: 400,
  },
  "video-url": {
    meta: 4500,
    audio: 12000,
    sound: 3000,
    video: 4000,
    frames: 5000,
    speech: 14000,
    extract: 14000,
  },
  "video-file": {
    load: 2000,
    sound: 3000,
    frames: 4000,
    cover: 800,
    speech: 14000,
    extract: 13000,
  },
  photo: { photos: 2000, convert: 2500, upload: 1200, extract: 12000 },
  pdf: { load: 1500, pdf: 5000, upload: 1000, extract: 14000 },
  audio: { load: 1500, convert: 2500, speech: 12000, extract: 12000 },
  text: { extract: 7000, save: 300 },
};

export function defaultStepMs(id: string, source: ImportSource): number {
  return SOURCE_STEP_MS[source]?.[id] ?? BASE_STEP_MS[id] ?? 2000;
}

/** The step that runs now, or the last one that finished. */
export function currentStepIndex(steps: ImportStep[]): number {
  if (steps.length === 0) return -1;
  const current = steps.findIndex((step) => step.status === "current");
  if (current >= 0) return current;
  let lastDone = -1;
  steps.forEach((step, index) => {
    if (step.status === "done") lastDone = index;
  });
  return lastDone >= 0 ? lastDone : 0;
}

/**
 * Expected time left in the whole import. The running step counts down to its
 * expected end; once it runs over, that overrun counts up again, so the bar
 * slows down instead of sitting on a finished slice. Later steps keep their
 * expected time.
 */
export function expectedRemainingMs(
  steps: ImportStep[],
  expectedMs: Record<string, number>,
  localMs: number,
): number {
  const index = currentStepIndex(steps);
  if (index < 0) return 0;
  const step = steps[index];
  if (!step) return 0;

  if (step.status !== "current") {
    return steps
      .filter((item) => item.status === "pending")
      .reduce((sum, item) => sum + (expectedMs[item.id] ?? 0), 0);
  }

  const base = Math.max(0, expectedMs[step.id] ?? 0);
  const local = Math.max(0, localMs);
  const own = Math.max(0, base - local);
  // An overrun adds time to the estimate, but only up to one more expected
  // duration: the bar must keep moving toward the end, not stall halfway.
  const overrun = Math.max(0, local - base);
  const extra = base * (1 - Math.exp(-overrun / Math.max(1, base)));
  let later = 0;
  for (let next = index + 1; next < steps.length; next += 1) {
    const item = steps[next];
    if (item) later += Math.max(0, expectedMs[item.id] ?? 0);
  }
  return own + extra + later;
}

/**
 * Position on the expected timeline: where the bar should stand right now.
 * A quarter of the running step's expected time is kept as slack, so a step
 * that runs over still has room to move.
 */
export function progressAtTime(
  steps: ImportStep[],
  expectedMs: Record<string, number>,
  elapsedMs: number,
  localMs: number,
): number {
  const remaining = expectedRemainingMs(steps, expectedMs, localMs);
  const index = currentStepIndex(steps);
  const base = index >= 0 ? Math.max(0, expectedMs[steps[index]?.id ?? ""] ?? 0) : 0;
  const slack = remaining + 0.25 * base;
  if (slack <= 0) return 96;
  const elapsed = Math.max(0, elapsedMs);
  return Math.max(1, Math.min(96, 1 + 94 * (elapsed / (elapsed + slack))));
}

/**
 * One frame of the smoothing: frame-rate independent, never backwards.
 * 300 ms brings the bar most of the way to a new target.
 */
export function advance(current: number, target: number, dtSeconds: number, tau = 0.3): number {
  const dt = Math.max(0, Math.min(0.25, dtSeconds));
  return Math.max(current, current + (target - current) * (1 - Math.exp(-dt / tau)));
}

/** Final value for a frame: never below the value already shown. */
export function clampValue(current: number, value: number): number {
  return Math.max(current, Math.min(96, value));
}

/**
 * One rendered frame. The bar moves toward 96 at a rate that would use up the
 * expected time left: fast when much is left, slower when a step runs over.
 * A state change only changes the rate, never the position. The bar may cover
 * at most three step widths in one second.
 */
export function nextProgress(
  current: number,
  steps: ImportStep[],
  expectedMs: Record<string, number>,
  localMs: number,
  dtSeconds: number,
  reduced = false,
  elapsedMs = 0,
): number {
  if (reduced) return progressAtTime(steps, expectedMs, elapsedMs, localMs);
  const dt = Math.max(0, Math.min(0.25, dtSeconds));
  const remaining = expectedRemainingMs(steps, expectedMs, localMs);
  const index = currentStepIndex(steps);
  const base = index >= 0 ? Math.max(0, expectedMs[steps[index]?.id ?? ""] ?? 0) : 0;
  const effective = Math.max(remaining + 0.25 * base, 800);
  const increment = ((96 - current) * (dt * 1000)) / effective;
  const stepWidth = 95 / Math.max(1, steps.length);
  const maxDelta = 3 * stepWidth * dt;
  return clampValue(current, current + Math.min(increment, maxDelta));
}

/** Step duration for the review list: "2,4 s", "1:05 min". */
export function formatStepMs(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 500) return null;
  if (ms < 60_000) {
    return `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
  }
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")} min`;
}

/** Duration for the expected line: "40 s", "1:05 min". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "1 s";
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")} min`;
}
