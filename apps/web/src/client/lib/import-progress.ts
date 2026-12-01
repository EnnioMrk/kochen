import type { ImportSource, ImportStep } from "@rezeptor/contracts";

/** German label for every step id the worker reports. */
export const STEP_LABELS: Record<string, string> = {
  queue: "Warteschlange",
  fetch: "Seite laden",
  read: "Seite auswerten",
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
  audio: "Audio",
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
    fetch: 2400,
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

/**
 * How much of the bar one step owns. Done steps use the measured time but
 * never less than their average: the bar already moved through that average,
 * so a fast step must not make the total shrink and pull the value back.
 */
export function stepWeight(step: ImportStep, source: ImportSource): number {
  const fallback = defaultStepMs(step.id, source);
  if (step.status === "skipped") return 0;
  if (step.status === "done") {
    // Without history, keep only the share the bar may already have shown
    // (96 % of the guess), so a fast step cannot pull the value back.
    return Math.max(step.ms ?? 0, step.averageMs ?? fallback * 0.96);
  }
  if (step.status === "current") {
    return Math.max(step.ms ?? 0, step.averageMs ?? fallback, 250);
  }
  return Math.max(step.averageMs ?? fallback, 250);
}

/** The expected end-to-end time: the sum of the step shares. */
export function expectedTotalMs(steps: ImportStep[], source: ImportSource): number {
  return steps.reduce((sum, step) => sum + stepWeight(step, source), 0);
}

/**
 * Fixed schedule of one import: every step owns a slice of time and a slice
 * of the bar, in proportion to its expected duration. The schedule is built
 * once per job, so a step that finishes early or late cannot move the
 * boundaries of the others.
 */
export type StepSchedule = {
  totalMs: number;
  timeStart: number[];
  timeEnd: number[];
  barStart: number[];
  barEnd: number[];
};

export function buildSchedule(
  steps: ImportStep[],
  expectedMs: Record<string, number>,
): StepSchedule {
  const weights = steps.map((step) => Math.max(0, expectedMs[step.id] ?? 0));
  let totalMs = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalMs <= 0) {
    for (let index = 0; index < weights.length; index += 1) weights[index] = 1000;
    totalMs = weights.length * 1000;
  }

  const timeStart: number[] = [];
  const timeEnd: number[] = [];
  const barStart: number[] = [];
  const barEnd: number[] = [];
  let time = 0;
  let bar = 1;
  for (const weight of weights) {
    timeStart.push(time);
    time += weight;
    timeEnd.push(time);
    barStart.push(bar);
    bar += (95 * weight) / totalMs;
    barEnd.push(bar);
  }
  return { totalMs, timeStart, timeEnd, barStart, barEnd };
}

/**
 * The bar value for a fixed schedule.
 *
 * - On time, the bar reaches the end of the running step when the expected
 *   time is over. It moves at a steady rate over the whole import.
 * - A step that finishes early does not pull the bar forward: the schedule
 *   keeps the pace until the next step is due, so the next step starts on
 *   time instead of with a jump.
 * - A step that runs late holds the bar inside its own slice with a slower
 *   exponential creep, so it moves but never enters the next step.
 * - The bar never falls more than three steps behind the step that is really
 *   running. The caller limits the catch-up speed.
 */
export function scheduleTarget(
  steps: ImportStep[],
  schedule: StepSchedule,
  elapsedMs: number,
): number {
  if (steps.length === 0) return 1;
  const time = Math.max(0, elapsedMs);

  let scheduled = steps.length - 1;
  for (let index = 0; index < steps.length; index += 1) {
    if (time < (schedule.timeEnd[index] ?? 0)) {
      scheduled = index;
      break;
    }
  }

  let actual = steps.length - 1;
  const current = steps.findIndex((step) => step.status === "current");
  if (current >= 0) {
    actual = current;
  } else {
    let lastDone = -1;
    steps.forEach((step, index) => {
      if (step.status === "done") lastDone = index;
    });
    actual = lastDone >= 0 ? lastDone : 0;
  }
  actual = Math.max(0, Math.min(actual, steps.length - 1));

  const focus = Math.min(scheduled, actual);
  const startTime = schedule.timeStart[focus] ?? 0;
  const endTime = schedule.timeEnd[focus] ?? startTime + 1;
  const spanMs = Math.max(1, endTime - startTime);
  const local = Math.max(0, time - startTime);
  const share =
    local <= spanMs
      ? 0.99 * (local / spanMs)
      : 0.99 + 0.009 * (1 - Math.exp(-(local - spanMs) / (0.5 * spanMs)));

  const barStart = schedule.barStart[focus] ?? 1;
  const barEnd = schedule.barEnd[focus] ?? barStart;
  const target = barStart + (barEnd - barStart) * share;
  const floor = schedule.barStart[Math.max(0, actual - 3)] ?? 1;
  return Math.min(96, Math.max(1, target, floor));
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
 * One rendered frame. The bar eases toward the schedule target, but it may
 * cross at most three step widths in one second. A jump in the state (several
 * steps reported at once, a retry) becomes a short sweep, not a leap.
 */
export function nextDisplay(
  current: number,
  target: number,
  dtSeconds: number,
  stepCount: number,
  reduced = false,
): number {
  if (reduced) return clampValue(current, target);
  const stepWidth = 95 / Math.max(1, stepCount);
  const dt = Math.max(0, Math.min(0.25, dtSeconds));
  const maxDelta = 3 * stepWidth * dt;
  const eased = Math.min(advance(current, target, dt), current + maxDelta);
  return clampValue(current, eased);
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
