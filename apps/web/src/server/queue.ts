import { ApiError } from "./errors";

/**
 * A small work queue. A model call costs a provider slot, so the app runs a
 * few at a time and the rest wait in line. A full line or a long wait answers
 * 503 at once, which reads better than a request that hangs.
 */
export class WorkQueue {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    readonly name: string,
    private readonly concurrency: number,
    private readonly maxWaiting: number,
    private readonly waitMs: number,
  ) {}

  get depth(): number {
    return this.running + this.waiting.length;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await work();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.running < this.concurrency) {
      this.running += 1;
      return Promise.resolve();
    }
    if (this.waiting.length >= this.maxWaiting) {
      throw new ApiError("busy", 503, "Gerade suchen zu viele Leute. Bitte in einem Moment erneut.");
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const start = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.running += 1;
        resolve();
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const index = this.waiting.indexOf(start);
        if (index >= 0) this.waiting.splice(index, 1);
        reject(new ApiError("busy", 503, "Die Suche ist ausgelastet. Bitte in einem Moment erneut."));
      }, this.waitMs);
      this.waiting.push(start);
    });
  }

  private release(): void {
    this.running -= 1;
    const next = this.waiting.shift();
    if (next) next();
  }
}

/** The search queue: model calls only, so a slow query cannot hold a slot. */
export const searchQueue = new WorkQueue(
  "search",
  Number(process.env.SEARCH_CONCURRENCY ?? 4),
  Number(process.env.SEARCH_QUEUE ?? 40),
  8_000,
);
