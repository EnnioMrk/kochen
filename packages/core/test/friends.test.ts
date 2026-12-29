import { describe, expect, it } from "vitest";
import {
  escapeLikePattern,
  personRelation,
  personSearchPattern,
  rankFriendSuggestions,
  type SuggestionEdge,
} from "../src/friends";

const at = (day: number) => new Date(2026, 0, day);

function edge(
  candidateId: string,
  sourceId: string,
  myDay: number,
  sourceDay: number,
): SuggestionEdge {
  return { candidateId, sourceId, mySince: at(myDay), sourceSince: at(sourceDay) };
}

describe("rankFriendSuggestions", () => {
  it("ranks the worked example: count, then oldest source, then oldest friendship", () => {
    const edges = [
      edge("pete", "george", 1, 10),
      edge("kurt", "george", 1, 9),
      edge("elisa", "george", 1, 8),
      edge("fred", "george", 1, 7),
      edge("fred", "alf", 2, 6),
      edge("elisa", "alf", 2, 5),
      edge("pete", "alf", 2, 4),
      edge("george", "fred", 3, 3),
      edge("alf", "fred", 3, 2),
      edge("anton", "fred", 3, 1),
      edge("melissa", "fred", 3, 4),
    ];

    const ranked = rankFriendSuggestions(edges, {
      excludeIds: ["george", "alf", "fred"],
    });

    expect(ranked).toEqual([
      { candidateId: "elisa", mutualCount: 2 },
      { candidateId: "pete", mutualCount: 2 },
      { candidateId: "kurt", mutualCount: 1 },
      { candidateId: "anton", mutualCount: 1 },
      { candidateId: "melissa", mutualCount: 1 },
    ]);
  });

  it("puts more mutual friends first, even when the source is newer", () => {
    const ranked = rankFriendSuggestions([
      edge("two", "new", 9, 1),
      edge("two", "newer", 8, 1),
      edge("one", "oldest", 1, 1),
    ]);
    expect(ranked.map((row) => row.candidateId)).toEqual(["two", "one"]);
  });

  it("breaks the final tie by the source's friendship age", () => {
    const ranked = rankFriendSuggestions([
      edge("late", "george", 1, 20),
      edge("early", "george", 1, 2),
    ]);
    expect(ranked.map((row) => row.candidateId)).toEqual(["early", "late"]);
  });

  it("skips excluded people and myself", () => {
    const ranked = rankFriendSuggestions(
      [edge("friend", "george", 1, 1), edge("me", "george", 1, 1)],
      { excludeIds: ["friend", "me"] },
    );
    expect(ranked).toEqual([]);
  });
});

describe("personRelation", () => {
  it("maps accepted, pending, denied and a missing row", () => {
    expect(personRelation({ status: "accepted" })).toBe("friend");
    expect(personRelation({ status: "pending" })).toBe("pending");
    expect(personRelation({ status: "denied" })).toBe("none");
    expect(personRelation(null)).toBe("none");
    expect(personRelation(undefined)).toBe("none");
  });
});

describe("personSearchPattern", () => {
  it("trims and wraps the query for a partial match", () => {
    expect(personSearchPattern("  anna ")).toBe("%anna%");
  });

  it("escapes LIKE wildcards and backslashes", () => {
    expect(escapeLikePattern("50%_a\\b")).toBe("50\\%\\_a\\\\b");
    expect(personSearchPattern("a%b_c")).toBe("%a\\%b\\_c%");
  });
});
