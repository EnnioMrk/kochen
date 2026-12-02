import { describe, expect, it } from "vitest";
import { FilterDsl } from "@rezeptor/contracts";
import { addTagCondition, groupTagsByGenus, type TaxonomyTag } from "./searchFilter";

const base = FilterDsl.parse({});

const tags: TaxonomyTag[] = [
  { slug: "geburstag", label: "Geburtstag", usage: 4, genus: "anlass" },
  { slug: "sonntag", label: "Sonntag", usage: 9, genus: "anlass" },
  { slug: "schnell", label: "Schnell", usage: 6, genus: "aufwand" },
  { slug: "ofengericht", label: "Ofengericht", usage: 3, genus: "garmethode" },
  { slug: "alt", label: "Alt", usage: 1, genus: null },
];

describe("groupTagsByGenus", () => {
  it("puts each tag under its genus, in the order of the taxonomy", () => {
    const groups = groupTagsByGenus(tags);
    expect(groups.map((group) => group.id)).toEqual(["anlass", "aufwand", "garmethode", "ohne"]);
    expect(groups[0]?.label).toBe("Anlass");
    // Strongest tag first inside a genus.
    expect(groups[0]?.tags.map((tag) => tag.slug)).toEqual(["sonntag", "geburstag"]);
    expect(groups[0]?.usage).toBe(13);
  });

  it("keeps a tag without a genus reachable", () => {
    const groups = groupTagsByGenus(tags);
    const last = groups.at(-1);
    expect(last?.id).toBe("ohne");
    expect(last?.tags.map((tag) => tag.slug)).toEqual(["alt"]);
  });

  it("returns nothing for an empty library", () => {
    expect(groupTagsByGenus([])).toEqual([]);
  });
});

describe("addTagCondition", () => {
  it("adds a tag as must, must-not or one-of", () => {
    expect(addTagCondition(base, "sonntag", "must").tagsAll).toEqual(["sonntag"]);
    expect(addTagCondition(base, "sonntag", "mustNot").tagsNone).toEqual(["sonntag"]);
    expect(addTagCondition(base, "sonntag", "oneOf").tagsAny).toEqual(["sonntag"]);
  });

  it("moves a tag instead of leaving it in two lists", () => {
    const must = addTagCondition(base, "sonntag", "must");
    const banned = addTagCondition(must, "sonntag", "mustNot");
    expect(banned.tagsAll).toEqual([]);
    expect(banned.tagsNone).toEqual(["sonntag"]);
    expect(addTagCondition(banned, "sonntag", "oneOf").tagsNone).toEqual([]);
  });

  it("does not add the same tag twice", () => {
    const once = addTagCondition(base, "sonntag", "must");
    expect(addTagCondition(once, "sonntag", "must").tagsAll).toEqual(["sonntag"]);
  });

  it("keeps the other conditions of the wish", () => {
    const filter = FilterDsl.parse({ maxMinutes: 30, tagsAll: ["schnell"] });
    const next = addTagCondition(filter, "sonntag", "must");
    expect(next.maxMinutes).toBe(30);
    expect(next.tagsAll).toEqual(["schnell", "sonntag"]);
  });
});
