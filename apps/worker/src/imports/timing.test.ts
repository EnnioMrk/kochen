import { describe, expect, it } from "vitest";
import { createImportClock, msSince } from "./timing";

describe("createImportClock", () => {
  it("records the queue wait from job creation", () => {
    const clock = createImportClock(new Date(Date.now() - 4200));
    expect(clock.timings.waitMs).toBeGreaterThanOrEqual(4000);
    expect(clock.timings.waitMs).toBeLessThan(6000);
  });

  it("adds each phase and keeps detail spans", () => {
    const clock = createImportClock(new Date());
    clock.add("fetchMs", 1200);
    clock.add("fetchMs", 300);
    clock.span("aiMs", 2400);
    expect(clock.timings.fetchMs).toBe(1500);
    expect(clock.timings.spans?.aiMs).toBe(2400);
  });

  it("reports the end-to-end total when it finishes", () => {
    const clock = createImportClock(new Date(Date.now() - 2000));
    const done = clock.finish();
    expect(done.totalMs).toBeGreaterThanOrEqual(done.waitMs ?? 0);
  });

  it("copies the snapshot so a later write does not change it", () => {
    const clock = createImportClock(new Date());
    const first = clock.snapshot();
    clock.add("understandMs", 900);
    expect(first.understandMs).toBeUndefined();
    expect(clock.snapshot().understandMs).toBe(900);
  });
});

describe("msSince", () => {
  it("never returns a negative duration", () => {
    expect(msSince(1000, 900)).toBe(0);
    expect(msSince(1000, 1750)).toBe(750);
  });
});
