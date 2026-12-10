/**
 * Search terms the person used on this device, newest first. The list stays
 * here and never goes to the server: it is a shortcut, not a record.
 */
const STORAGE_KEY = "rezeptor.search.recent.v1";
/** How many terms the list keeps. */
const LIMIT = 8;
/** A window event, so every view of the list updates at once. */
export const RECENT_SEARCHES_EVENT = "rezeptor:recent-searches";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // A browser with storage off must not break the search.
    return null;
  }
}

function write(list: string[]): string[] {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* the list is a shortcut; a full disk changes nothing else */
  }
  try {
    window.dispatchEvent(new Event(RECENT_SEARCHES_EVENT));
  } catch {
    /* no window (a test or a worker) means no listener to tell */
  }
  return list;
}

/** One term, trimmed, with single spaces. */
function clean(term: string): string {
  return term.trim().replace(/\s+/g, " ");
}

export function readRecentSearches(): string[] {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map(clean)
      .filter((item) => item.length > 0)
      .slice(0, LIMIT);
  } catch {
    return [];
  }
}

/** Puts a term on top. A repeat moves up instead of appearing twice. */
export function addRecentSearch(term: string): string[] {
  const value = clean(term);
  if (!value) return readRecentSearches();
  const rest = readRecentSearches().filter((item) => item.toLowerCase() !== value.toLowerCase());
  return write([value, ...rest].slice(0, LIMIT));
}

/** Drops one term. */
export function removeRecentSearch(term: string): string[] {
  const value = clean(term).toLowerCase();
  return write(readRecentSearches().filter((item) => item.toLowerCase() !== value));
}

export function clearRecentSearches(): string[] {
  return write([]);
}
