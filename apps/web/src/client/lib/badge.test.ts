import { describe, expect, it } from "vitest";
import { badgeText } from "./badge";

describe("badgeText", () => {
  it("keeps single digit counts", () => {
    expect(badgeText(1)).toBe("1");
    expect(badgeText(9)).toBe("9");
  });

  it("clamps larger counts to 9+", () => {
    expect(badgeText(10)).toBe("9+");
    expect(badgeText(42)).toBe("9+");
  });

  it("never shows a negative number", () => {
    expect(badgeText(-2)).toBe("0");
  });
});
