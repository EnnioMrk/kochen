import { describe, expect, it } from "vitest";
import { FilterDsl } from "@rezeptor/contracts";
import { decodeFilter, encodeFilter, searchChips } from "./searchFilter";

describe("searchChips", () => {
  it("names every condition and removes only its own", () => {
    const filter = FilterDsl.parse({
      tagsAll: ["sonntag"],
      tagsNone: ["schnell"],
      ingredients: ["Zwiebel"],
      maxMinutes: 30,
    });
    const chips = searchChips(filter);
    const tag = chips.find((chip) => chip.id === "tag:sonntag");
    expect(tag?.label).toBe("Tag: sonntag");
    expect(tag?.remove?.tagsAll).toEqual([]);
    // The same click leaves every other condition alone.
    expect(tag?.remove?.tagsNone).toEqual(["schnell"]);
    expect(tag?.remove?.maxMinutes).toBe(30);
  });

  it("shows the nested tree as one sentence and drops it as one", () => {
    const filter = FilterDsl.parse({
      logic: { and: [{ text: "Ofen" }, { not: { tag: "schnell" } }] },
    });
    const chip = searchChips(filter).find((item) => item.id === "logic");
    expect(chip?.label).toBe("Wort „Ofen“ und nicht Tag „schnell“");
    expect(chip?.remove?.logic).toBeNull();
  });

  it("keeps the owner and the sort visible but not removable at their default", () => {
    const chips = searchChips(FilterDsl.parse({}));
    expect(chips.map((chip) => chip.id)).toEqual(["owner", "sort"]);
    expect(chips.every((chip) => chip.remove === null)).toBe(true);
  });
});

describe("filter in the URL", () => {
  it("round-trips a filter", () => {
    const filter = FilterDsl.parse({ tagsAll: ["sonntag"], maxMinutes: 20 });
    expect(decodeFilter(encodeFilter(filter))).toEqual(filter);
  });

  it("refuses a filter from before the categories were dropped", () => {
    // Such a link must not run a half-read wish.
    expect(decodeFilter(JSON.stringify({ categories: ["wochenende"] }))).toBeNull();
    expect(decodeFilter("not json")).toBeNull();
    expect(decodeFilter(null)).toBeNull();
  });
});
