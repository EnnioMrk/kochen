/**
 * Search costs a model call, and the same wish comes back: a reload, a back
 * button, the example buttons on an empty page. Two small caches keep that
 * work out of the provider.
 *
 * - `wishCache` maps one normalized wish to the filter the model read from it.
 * - `resultCache` maps one filter to its recipes and counts.
 *
 * Both entries live one hour. A recipe write bumps the version, so a new
 * recipe does not stay hidden until the hour is over.
 */

type Entry<V> = { value: V; expiresAt: number };

export class TtlCache<V> {
  private readonly entries = new Map<string, Entry<V>>();

  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
  ) {}

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    // Touch, so the least recently used key leaves first.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, now = Date.now()): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: now + this.ttlMs });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export const SEARCH_TTL_MS = 60 * 60_000;

/** A parsed wish: the filter plus what the model had to repair. */
export type ParsedWish = { filter: unknown; problems: Array<{ code: string; message: string }>; repairs: number };

/**
 * A finished result. The page shows it again without a query, and the next
 * page of the same filter extends it.
 */
export type CachedResult<T> = { value: T };

const wishCache = new TtlCache<ParsedWish>(SEARCH_TTL_MS, 500);
const resultCache = new TtlCache<CachedResult<unknown>>(SEARCH_TTL_MS, 500);
/** Tags, categories, friends and ingredient words: cheap to read, slow to gather. */
const worldCache = new TtlCache<unknown>(60_000, 500);

/** Every recipe write raises this, so stale results stop matching. */
let version = 0;

export function bumpSearchCache(): void {
  version += 1;
  resultCache.clear();
  wishCache.clear();
  worldCache.clear();
}

export function searchCacheVersion(): number {
  return version;
}

export function readWish(userId: string, wish: string): ParsedWish | undefined {
  return wishCache.get(`${version}:${userId}:${normalizeWish(wish)}`);
}

export function writeWish(userId: string, wish: string, parsed: ParsedWish): void {
  wishCache.set(`${version}:${userId}:${normalizeWish(wish)}`, parsed);
}

export function readResult<T>(userId: string, filter: unknown, offset: number): T | undefined {
  return resultCache.get(`${version}:${userId}:${offset}:${JSON.stringify(filter)}`)?.value as T | undefined;
}

export function writeResult<T>(userId: string, filter: unknown, offset: number, value: T): void {
  resultCache.set(`${version}:${userId}:${offset}:${JSON.stringify(filter)}`, { value });
}

/** Two wishes that differ only in space and case are one wish. */
export function normalizeWish(wish: string): string {
  return wish.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Only for tests: forget everything and reset the version. */
export function resetSearchCache(): void {
  version = 0;
  wishCache.clear();
  resultCache.clear();
  worldCache.clear();
}

export function readWorld<T>(userId: string): T | undefined {
  return worldCache.get(`${version}:${userId}`) as T | undefined;
}

export function writeWorld<T>(userId: string, world: T): void {
  worldCache.set(`${version}:${userId}`, world);
}
