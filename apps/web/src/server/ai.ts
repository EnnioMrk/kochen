import { createProvider, AiUnavailableError, type AiProvider } from "@rezeptor/ai";
import { aiUnavailable, rateLimited } from "./errors";

let provider: AiProvider | null = null;

type Breaker = { failures: number; openedAt: number };
/** One breaker per feature: a search blip must not stop an import. */
const breakers = new Map<string, Breaker>();
const breakerFor = (feature: string): Breaker => {
  const found = breakers.get(feature) ?? { failures: 0, openedAt: 0 };
  breakers.set(feature, found);
  return found;
};

/** Circuit breaker: 3 failures open the breaker of one feature for 60 seconds. */
export async function aiCall<T>(fn: (provider: AiProvider) => Promise<T>, feature = "general"): Promise<T> {
  const breaker = breakerFor(feature);
  if (breaker.openedAt !== 0 && performance.now() - breaker.openedAt < 60_000) throw aiUnavailable();
  try {
    provider ??= createProvider();
    const result = await fn(provider);
    breaker.failures = 0;
    return result;
  } catch (error) {
    // A bad answer is not an outage. Only a provider failure opens the breaker
    // and becomes "die KI antwortet nicht".
    if (error instanceof AiUnavailableError) {
      breaker.failures += 1;
      if (breaker.failures >= 3) breaker.openedAt = performance.now();
      throw aiUnavailable();
    }
    throw error;
  }
}

const buckets = new Map<string, number[]>();
let calls = 0;

export function rateLimit(key: string, max: number, windowMs = 3_600_000): void {
  const now = Date.now();
  // Every few hundred calls the stale keys go, so the map cannot grow forever.
  if (++calls % 500 === 0) {
    for (const [bucketKey, list] of buckets) {
      if (list.length === 0 || now - list[list.length - 1]! >= windowMs) buckets.delete(bucketKey);
    }
  }
  const list = (buckets.get(key) ?? []).filter((at) => now - at < windowMs);
  if (list.length >= max) throw rateLimited();
  list.push(now);
  buckets.set(key, list);
}

export function aiReady(): boolean {
  try {
    provider ??= createProvider();
    return true;
  } catch {
    return false;
  }
}
