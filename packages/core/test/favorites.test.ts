import { describe, expect, it } from "vitest";
import { compileFilter, relaxVariants } from "../src/filter";

const base = {
  tagsAll: [], tagsAny: [], tagsNone: [], ratings: [], cookedBy: [],
  neverCookedBy: [], cookedBeforeDays: null, authors: [], ingredients: [],
  ingredientsExclude: [], text: [], maxMinutes: null, similarTo: null, logic: null,
  owner: "all" as const, favorites: false, sort: "newest" as const,
};
const ctx = {
  viewerId: "me-id",
  friendIds: ["friend-id"],
  persons: { me: "me-id" },
  knownTags: [],
  similarToId: null,
};

describe("favorite filter", () => {
  it("limits the result to the viewer's favorites", () => {
    const { sql, params } = compileFilter({ ...base, favorites: true }, ctx);
    expect(sql).toContain("from recipe_favorites");
    expect(sql).toContain("rf.user_id = $");
    expect(params).toContain("me-id");
  });

  it("does not add the condition when favorites are not requested", () => {
    expect(compileFilter(base, ctx).whereSql).not.toContain("recipe_favorites");
  });

  it("offers removing the favorite condition when nothing matches", () => {
    const options = relaxVariants({ ...base, favorites: true });
    expect(options.some((option) => option.id === "favorites" && option.filter.favorites === false)).toBe(true);
  });
});
