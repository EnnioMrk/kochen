import type { ImportTimings } from "@rezeptor/contracts";

export type { ImportTimings };

export function msSince(startedAt: number, endedAt = Date.now()): number {
  return Math.max(0, Math.round(endedAt - startedAt));
}

/**
 * The job row carries the creation time, so the clock knows how long the
 * import waited. Every step writes its measured time; the payload keeps them
 * for the review page and the next import of the same kind.
 */
export type ImportClock = {
  readonly timings: ImportTimings;
  /** Close a phase and return its duration. */
  lap(): number;
  /** Start a new phase at the current moment. */
  mark(): void;
  add(phase: "waitMs" | "fetchMs" | "normalizeMs" | "understandMs", ms: number): void;
  span(name: string, ms: number): void;
  snapshot(): ImportTimings;
  finish(): ImportTimings;
};

export function createImportClock(createdAt: Date | string): ImportClock {
  const startedAt = Date.now();
  const created = new Date(createdAt).getTime();
  let phaseAt = startedAt;
  const timings: ImportTimings = {
    waitMs: Number.isFinite(created) ? msSince(created, startedAt) : 0,
    spans: {},
  };

  const snapshot = (): ImportTimings => ({
    ...timings,
    spans: { ...(timings.spans ?? {}) },
  });

  return {
    timings,
    lap() {
      const ms = msSince(phaseAt);
      phaseAt = Date.now();
      return ms;
    },
    mark() {
      phaseAt = Date.now();
    },
    add(phase, ms) {
      timings[phase] = (timings[phase] ?? 0) + Math.max(0, Math.round(ms));
    },
    span(name, ms) {
      if (!Number.isFinite(ms) || ms <= 0) return;
      timings.spans = timings.spans ?? {};
      timings.spans[name] = (timings.spans[name] ?? 0) + Math.round(ms);
    },
    snapshot,
    finish() {
      // End to end: the queue wait plus the work.
      timings.totalMs = (timings.waitMs ?? 0) + msSince(startedAt);
      return snapshot();
    },
  };
}
