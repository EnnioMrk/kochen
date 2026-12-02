import { describe, expect, it } from "vitest";
import { VIEWING_WINDOW_S, isBeingViewed } from "./import-notify";

/**
 * A member who sits on the review page must not get a notification for the
 * import they watch. The page polls every two seconds, so a fresh `viewed_at`
 * is the proof that it is open.
 */
const now = new Date("2026-12-02T12:00:00.000Z");
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000);

describe("import notification", () => {
  it("stays quiet while the review page is open", () => {
    expect(isBeingViewed(secondsAgo(0), now)).toBe(true);
    expect(isBeingViewed(secondsAgo(2), now)).toBe(true);
    expect(isBeingViewed(secondsAgo(VIEWING_WINDOW_S), now)).toBe(true);
  });

  it("notifies once the page let go", () => {
    expect(isBeingViewed(secondsAgo(VIEWING_WINDOW_S + 1), now)).toBe(false);
    expect(isBeingViewed(secondsAgo(600), now)).toBe(false);
  });

  it("notifies an import nobody opened", () => {
    expect(isBeingViewed(null, now)).toBe(false);
    expect(isBeingViewed(new Date("nope"), now)).toBe(false);
  });
});
