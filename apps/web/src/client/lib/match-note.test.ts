import { describe, expect, it } from "vitest";
import { matchNote } from "./match-note";

describe("matchNote", () => {
  it("hides a perfect match", () => {
    expect(matchNote(1, undefined, undefined)).toBeUndefined();
  });

  it("shows a weaker match", () => {
    expect(matchNote(0.5, undefined, undefined)).toBe("Passung 50 %");
  });

  it("keeps the similarity and the shared parts of a similar wish", () => {
    expect(matchNote(undefined, 0.56, ["Mehl"])).toBe("Ähnlichkeit 56 % · teilt Mehl");
  });

  it("does not say the same number twice", () => {
    expect(matchNote(0.56, 0.56, undefined)).toBe("Ähnlichkeit 56 %");
  });

  it("keeps both numbers when a word shapes them", () => {
    expect(matchNote(0.75, 0.5, undefined)).toBe("Passung 75 % · Ähnlichkeit 50 %");
  });
});
