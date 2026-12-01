import type { ImportStep } from "@rezeptor/contracts";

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

/**
 * First-run guesses in milliseconds, used until this member has measured
 * runs. The names match the worker's step ids.
 */
export const DEFAULT_STEP_MS: Record<string, number> = {
  queue: 2500,
  fetch: 2500,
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

/**
 * How much of the bar one step owns. Done steps use the measured time but
 * never less than their average: the bar already moved through that average,
 * so a fast step must not make the total shrink and pull the value back.
 */
export function stepWeight(step: ImportStep): number {
  const average = step.averageMs ?? DEFAULT_STEP_MS[step.id] ?? 2000;
  if (step.status === "skipped") return 0;
  if (step.status === "done") return Math.max(step.ms ?? 0, average);
  if (step.status === "current") return Math.max(step.ms ?? 0, average, 250);
  return Math.max(average, 250);
}

/** Share of a step to show after `ratio` of its expected time. */
export function stepFraction(ratio: number): number {
  const t = Math.max(0, Number.isFinite(ratio) ? ratio : 0);
  if (t <= 1) return 0.96 * t;
  return 0.96 + 0.03 * (1 - Math.exp(-(t - 1) * 1.2));
}

/** Bar value, 1..96, while the import runs. */
export function stepProgress(steps: ImportStep[], elapsedMs: number): number {
  const total = steps.reduce((sum, step) => sum + stepWeight(step), 0);
  if (total <= 0) return 1;
  const done = steps
    .filter((step) => step.status === "done")
    .reduce((sum, step) => sum + stepWeight(step), 0);
  const current = steps.find((step) => step.status === "current");
  const running = current ? stepWeight(current) * stepFraction(elapsedMs / stepWeight(current)) : 0;
  return 1 + 95 * Math.min(1, (done + running) / total);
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
