import type { ImportEstimate, JobState } from "@rezeptor/contracts";

/** The four states a job runs through before the draft is ready. */
export type ImportPhase = "queued" | "fetching" | "normalizing" | "understanding";

export type ImportKind = "photo" | "pdf" | "video" | "audio" | "text" | "link";

export const PHASES: ImportPhase[] = ["queued", "fetching", "normalizing", "understanding"];

/**
 * Percentage range each phase owns. The worker cannot report inside a phase,
 * so the bar drifts through its range at the measured speed of that phase.
 * The last range stops at 96: nothing reaches 100 before the draft exists.
 */
export const BANDS: Record<ImportPhase, { from: number; to: number }> = {
  queued: { from: 3, to: 10 },
  fetching: { from: 10, to: 44 },
  normalizing: { from: 44, to: 58 },
  understanding: { from: 58, to: 96 },
};

/** First-run guesses, used until this member has measured imports. */
const DEFAULTS: Record<ImportKind, Record<ImportPhase, number>> = {
  link: { queued: 2500, fetching: 5000, normalizing: 600, understanding: 14000 },
  photo: { queued: 2500, fetching: 2500, normalizing: 3000, understanding: 12000 },
  pdf: { queued: 2500, fetching: 2500, normalizing: 6000, understanding: 14000 },
  video: { queued: 2500, fetching: 22000, normalizing: 800, understanding: 15000 },
  audio: { queued: 2500, fetching: 2500, normalizing: 2500, understanding: 14000 },
  text: { queued: 2000, fetching: 300, normalizing: 300, understanding: 7000 },
};

const MIN_MS: Record<ImportPhase, number> = {
  queued: 1200,
  fetching: 1200,
  normalizing: 250,
  understanding: 3000,
};

const MAX_MS = 5 * 60 * 1000;

export function phaseOf(state: JobState): ImportPhase | null {
  return PHASES.includes(state as ImportPhase) ? (state as ImportPhase) : null;
}

/** The estimate field behind each phase. The queue is the measured wait. */
const ESTIMATE_KEY: Record<ImportPhase, keyof ImportEstimate> = {
  queued: "waitMs",
  fetching: "fetchMs",
  normalizing: "normalizeMs",
  understanding: "understandMs",
};

/**
 * How long this phase should take: the median of this member's measured
 * imports of the same kind, the first-run guess when there is none.
 */
export function phaseExpectedMs(
  phase: ImportPhase,
  kind: ImportKind,
  estimate: ImportEstimate | null | undefined,
  position?: number | null,
): number {
  const measured = estimate?.[ESTIMATE_KEY[phase]];
  const base = typeof measured === "number" && measured > 0 ? measured : DEFAULTS[kind][phase];
  const queued = phase === "queued" ? 1 + Math.max(0, position ?? 0) : 1;
  return Math.min(MAX_MS, Math.max(MIN_MS[phase], base * queued));
}

/**
 * Share of the phase range to show after `ratio` of the expected time:
 * fast at the start, ~92 % of the range at the expected time, a slow creep
 * after that so a long step never looks frozen.
 */
export function phaseFraction(ratio: number): number {
  const t = Math.max(0, Number.isFinite(ratio) ? ratio : 0);
  if (t <= 1) return 0.97 * (1 - Math.exp(-3 * t));
  return 0.97 + 0.028 * (1 - Math.exp(-1.2 * (t - 1)));
}

/** Target inside the phase range. Never below the value already shown. */
export function bandTarget(anchor: number, phase: ImportPhase, fraction: number): number {
  const to = BANDS[phase].to;
  const start = Math.min(Math.max(0, anchor), to);
  return Math.min(to, start + (to - start) * Math.max(0, Math.min(1, fraction)));
}

/**
 * One frame of the smoothing: frame-rate independent, never backwards.
 * 300 ms brings the bar most of the way to a new target.
 */
export function advance(current: number, target: number, dtSeconds: number, tau = 0.3): number {
  const dt = Math.max(0, Math.min(0.25, dtSeconds));
  return Math.max(current, current + (target - current) * (1 - Math.exp(-dt / tau)));
}

/**
 * Final value for a frame: inside the phase range, never below the value
 * already shown. A retry sends the job back to an earlier step, and the bar
 * must not sprint backwards for it.
 */
export function clampValue(current: number, phase: ImportPhase, value: number): number {
  return Math.max(current, Math.min(BANDS[phase].to, value));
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
