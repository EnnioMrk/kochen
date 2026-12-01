import { describe, expect, it } from "vitest";
import type { ImportStep } from "@rezeptor/contracts";
import {
  advance,
  clampValue,
  formatStepMs,
  stepFraction,
  stepLabel,
  stepProgress,
  stepWeight,
} from "./import-progress";

const step = (
  id: string,
  status: ImportStep["status"],
  ms: number | null = null,
  averageMs: number | null = null,
): ImportStep => ({ id, status, ms, averageMs });

describe("stepLabel", () => {
  it("names known steps in German", () => {
    expect(stepLabel("extract")).toBe("Rezept erkennen");
    expect(stepLabel("frames")).toBe("Bilder entnehmen");
  });

  it("falls back to the id for an unknown step", () => {
    expect(stepLabel("future-step")).toBe("future-step");
  });
});

describe("stepWeight", () => {
  it("gives a skipped step no share", () => {
    expect(stepWeight(step("audio", "skipped", null, 9000))).toBe(0);
  });

  it("uses the measured time of a done step, never below its average", () => {
    expect(stepWeight(step("extract", "done", 18000, 12000))).toBe(18000);
    expect(stepWeight(step("extract", "done", 2000, 12000))).toBe(12000);
  });

  it("uses the average for the current and pending steps", () => {
    expect(stepWeight(step("speech", "current", null, 11000))).toBe(11000);
    expect(stepWeight(step("speech", "pending", null, 11000))).toBe(11000);
  });

  it("has a first-run guess when no average exists", () => {
    expect(stepWeight(step("captions", "pending"))).toBeGreaterThan(0);
    expect(stepWeight(step("unknown", "pending"))).toBe(2000);
  });
});

describe("stepFraction", () => {
  it("starts at zero and reaches 96 percent of the share at the expected time", () => {
    expect(stepFraction(0)).toBe(0);
    expect(stepFraction(1)).toBeCloseTo(0.96, 5);
  });

  it("grows without shrinking and stays below the full share", () => {
    let last = 0;
    for (let ratio = 0; ratio <= 8; ratio += 0.05) {
      const value = stepFraction(ratio);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
    expect(stepFraction(60)).toBeLessThan(1);
  });
});

describe("stepProgress", () => {
  it("starts at the base when every step waits", () => {
    expect(stepProgress([step("extract", "pending", null, 9000)], 0)).toBe(1);
  });

  it("moves through the current step at a steady rate", () => {
    const steps = [step("fetch", "done", 1000, 1000), step("extract", "current", null, 1000)];
    const half = stepProgress(steps, 500);
    const quarter = stepProgress(steps, 250);
    expect(half).toBeGreaterThan(quarter);
    expect(half - quarter).toBeLessThan(quarter);
    expect(half).toBeCloseTo(1 + 95 * ((1000 + 480) / 2000), 3);
  });

  it("keeps the total share of a fast step so the value cannot fall", () => {
    const before = [step("fetch", "done", 4000, 4000), step("extract", "current", null, 12000)];
    const after = [step("fetch", "done", 4000, 4000), step("extract", "done", 200, 12000)];
    expect(stepProgress(after, 0)).toBeGreaterThanOrEqual(stepProgress(before, 11500));
  });

  it("never passes 96 while the draft does not exist", () => {
    const steps = [step("queue", "done", 3000, 3000), step("extract", "current", null, 12000)];
    expect(stepProgress(steps, 10 * 60_000)).toBeLessThanOrEqual(96);
  });

  it("stops at 96 when every step is done", () => {
    expect(stepProgress([step("save", "done", 300, 400)], 0)).toBeCloseTo(96, 5);
  });
});

describe("advance", () => {
  it("never goes backwards", () => {
    expect(advance(30, 20, 0.05)).toBe(30);
  });

  it("closes most of a gap in a few frames", () => {
    let value = 40;
    for (let frame = 0; frame < 60; frame += 1) value = advance(value, 58, 1 / 60);
    expect(value).toBeGreaterThan(57);
    expect(value).toBeLessThanOrEqual(58);
  });
});

describe("clampValue", () => {
  it("caps the bar at 96 and never goes backwards", () => {
    expect(clampValue(10, 200)).toBe(96);
    expect(clampValue(80, 10)).toBe(80);
  });
});

describe("formatStepMs", () => {
  it("hides steps too short to notice", () => {
    expect(formatStepMs(120)).toBeNull();
    expect(formatStepMs(undefined)).toBeNull();
  });

  it("uses German decimal commas for seconds", () => {
    expect(formatStepMs(2400)).toBe("2,4 s");
  });

  it("uses minutes after one minute", () => {
    expect(formatStepMs(65_000)).toBe("1:05 min");
  });
});
