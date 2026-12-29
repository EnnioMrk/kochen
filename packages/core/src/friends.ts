/** One edge of the friends-of-friends graph: my friend `sourceId` is also
 * friends with `candidateId`. */
export type SuggestionEdge = {
  candidateId: string;
  sourceId: string;
  /** When I became friends with the source. */
  mySince: Date | string | number;
  /** When the source became friends with the candidate. */
  sourceSince: Date | string | number;
};

export type FriendSuggestion = {
  candidateId: string;
  /** Number of my friends who know the candidate. */
  mutualCount: number;
};

type Source = { sourceId: string; mySince: number; sourceSince: number };

function moment(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
}

/**
 * Rank people my friends know, in this order:
 * 1. more mutual friends first;
 * 2. then by the source friend, oldest source first; when two candidates
 *    share the source, the older friendship with the source wins;
 * 3. then by name, so the order is stable.
 */
export function rankFriendSuggestions(
  edges: SuggestionEdge[],
  options: { excludeIds?: Iterable<string> } = {},
): FriendSuggestion[] {
  const excluded = new Set(options.excludeIds ?? []);
  const byCandidate = new Map<string, Source[]>();
  for (const edge of edges) {
    if (excluded.has(edge.candidateId) || edge.candidateId === edge.sourceId) continue;
    const sources = byCandidate.get(edge.candidateId) ?? [];
    sources.push({
      sourceId: edge.sourceId,
      mySince: moment(edge.mySince),
      sourceSince: moment(edge.sourceSince),
    });
    byCandidate.set(edge.candidateId, sources);
  }

  const candidates = [...byCandidate.entries()].map(([candidateId, sources]) => ({
    candidateId,
    sources: sources.sort(compareSources),
  }));

  candidates.sort((a, b) => {
    if (a.sources.length !== b.sources.length) return b.sources.length - a.sources.length;
    for (let index = 0; index < a.sources.length; index += 1) {
      const order = compareSources(a.sources[index]!, b.sources[index]!);
      if (order !== 0) return order;
    }
    return a.candidateId.localeCompare(b.candidateId);
  });

  return candidates.map(({ candidateId, sources }) => ({
    candidateId,
    mutualCount: sources.length,
  }));
}

function compareSources(a: Source, b: Source): number {
  if (a.sourceId === b.sourceId) return a.sourceSince - b.sourceSince;
  if (a.mySince !== b.mySince) return a.mySince - b.mySince;
  return a.sourceId.localeCompare(b.sourceId);
}

export type PersonRelation = "friend" | "pending" | "none";

/**
 * Turn a friendship row between the viewer and another person into the
 * relation shown beside a search result. A denied row counts as none so the
 * viewer can send a new request.
 */
export function personRelation(
  state: { status: string } | null | undefined,
): PersonRelation {
  if (!state) return "none";
  if (state.status === "accepted") return "friend";
  if (state.status === "pending") return "pending";
  return "none";
}

/** Escape the LIKE wildcards in a literal search term. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** A case-insensitive partial match pattern for a person name query. */
export function personSearchPattern(query: string): string {
  return `%${escapeLikePattern(query.trim())}%`;
}
