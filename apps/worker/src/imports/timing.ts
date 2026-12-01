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

/* ------------------------------------------------------------ named steps */

/** Progress the worker writes while an import runs. */
export type StepProgress = {
  plan: string[];
  current: string | null;
  /** Epoch milliseconds, server clock: when the current step started. */
  startedAt: number | null;
  done: Record<string, number>;
  skipped: string[];
};

/** What a library function needs to report its own steps. */
export type StepTrace = {
  start(id: string): void;
  end(id: string, ms?: number): void;
  skip(id: string): void;
  run<T>(id: string, task: () => Promise<T> | T): Promise<T>;
};

/** Run one operation as a named step. Without a trace it costs nothing. */
export async function traceStep<T>(
  trace: StepTrace | undefined,
  id: string,
  task: () => Promise<T> | T,
): Promise<T> {
  if (!trace) return task();
  return trace.run(id, task);
}

const FLUSH_MS = 200;

/**
 * Collects the named steps of one import and writes them to the job, so the
 * review page can show each step while it runs. Writes are serialized and
 * debounced: a photo loop that reports the same step ten times costs one
 * write, not twenty.
 */
export class JobStepTracker implements StepTrace {
  private plan: string[] = [];
  private current: string | null = null;
  private startedAt: number | null = null;
  private readonly done = new Map<string, number>();
  private readonly skipped = new Set<string>();
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private closed = false;

  constructor(
    private readonly save: (progress: StepProgress, fraction: number) => Promise<void>,
  ) {}

  setPlan(plan: string[]): void {
    this.plan = [...plan];
    this.schedule(0);
  }

  start(id: string): void {
    if (this.closed) return;
    if (this.current !== id) {
      this.current = id;
      this.startedAt = Date.now();
    }
    this.schedule();
  }

  end(id: string, ms?: number): void {
    if (this.closed) return;
    const value = id === this.current ? msSince(this.startedAt ?? Date.now()) : (ms ?? 0);
    const measured = typeof ms === "number" ? Math.max(0, Math.round(ms)) : value;
    this.done.set(id, (this.done.get(id) ?? 0) + measured);
    // Keep the step current until a different step starts. A photo loop runs
    // the same step once per photo; the bar must not flicker between them.
    this.schedule();
  }

  skip(id: string): void {
    if (this.closed) return;
    this.skipped.add(id);
    if (this.current === id) {
      this.current = null;
      this.startedAt = null;
    }
    this.schedule();
  }

  async run<T>(id: string, task: () => Promise<T> | T): Promise<T> {
    this.start(id);
    const at = Date.now();
    try {
      return await task();
    } finally {
      this.end(id, msSince(at));
    }
  }

  /** The measured time per step, for the timings history. */
  measured(): Record<string, number> {
    return Object.fromEntries(this.done);
  }

  snapshot(): StepProgress {
    return {
      plan: [...this.plan],
      current: this.current,
      startedAt: this.startedAt,
      done: Object.fromEntries(this.done),
      skipped: [...this.skipped],
    };
  }

  /** Step share for the coarse progress column, 0..1. */
  fraction(): number {
    const total = Math.max(1, this.plan.length);
    const finished = this.done.size + this.skipped.size;
    return Math.min(1, (finished + (this.current ? 0.5 : 0)) / total);
  }

  /** Write the latest state now and wait for every queued write. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.dirty) {
      this.dirty = false;
      this.chain = this.chain
        .then(() => this.save(this.snapshot(), this.fraction()))
        .catch(() => undefined);
    }
    await this.chain;
  }

  /** Stop reporting. The caller flushes before it finishes the job. */
  async close(): Promise<void> {
    await this.flush();
    this.closed = true;
  }

  private schedule(delay = FLUSH_MS): void {
    if (this.closed) return;
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
    this.timer.unref?.();
  }
}
