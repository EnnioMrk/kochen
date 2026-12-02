import { describe, expect, it } from "vitest";
import type { ImportStep } from "@rezeptor/contracts";
import {
  SOURCE_LABELS,
  advance,
  clampValue,
  currentStepIndex,
  defaultStepMs,
  expectedRemainingMs,
  formatDuration,
  formatStepMs,
  nextProgress,
  progressAtTime,
  stepLabel,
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

describe("currentStepIndex", () => {
  it("finds the running step", () => {
    const steps = [step("a", "done"), step("b", "current"), step("c", "pending")];
    expect(currentStepIndex(steps)).toBe(1);
  });

  it("falls back to the last done step, then to the first", () => {
    expect(currentStepIndex([step("a", "done"), step("b", "pending")])).toBe(0);
    expect(currentStepIndex([step("a", "pending")])).toBe(0);
    expect(currentStepIndex([])).toBe(-1);
  });
});

describe("expectedRemainingMs", () => {
  const steps = [step("a", "done"), step("b", "current"), step("c", "pending")];
  const expected = { a: 10000, b: 10000, c: 5000 };

  it("counts down the running step and adds the later steps", () => {
    expect(expectedRemainingMs(steps, expected, 0)).toBe(15000);
    expect(expectedRemainingMs(steps, expected, 4000)).toBe(11000);
  });

  it("counts up once the running step runs over, but stays bounded", () => {
    const early = expectedRemainingMs(steps, expected, 15000);
    const late = expectedRemainingMs(steps, expected, 25000);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeGreaterThan(5000);
    expect(late).toBeLessThan(5000 + 10000 + 10000);
  });

  it("sums the pending steps when none runs", () => {
    const idle = [step("a", "done"), step("b", "pending"), step("c", "pending")];
    expect(expectedRemainingMs(idle, expected, 0)).toBe(15000);
  });
});

describe("progressAtTime", () => {
  const steps = [step("a", "current"), step("b", "pending")];
  const expected = { a: 10000, b: 10000 };

  it("starts at the base", () => {
    expect(progressAtTime(steps, expected, 0, 0)).toBeCloseTo(1, 5);
  });

  it("grows with the elapsed time and stops at 96", () => {
    const quarter = progressAtTime(steps, expected, 5000, 5000);
    const half = progressAtTime(steps, expected, 10000, 10000);
    expect(half).toBeGreaterThan(quarter);
    expect(progressAtTime(steps, expected, 10 * 60_000, 10 * 60_000)).toBeGreaterThan(90);
  });
});

describe("nextProgress", () => {
  const steps = [step("a", "current"), step("b", "pending")];
  const expected = { a: 10000, b: 10000 };

  it("moves forward every frame", () => {
    let value = 10;
    for (let frame = 0; frame < 120; frame += 1) {
      const next = nextProgress(value, steps, expected, 1000, 1 / 60, false, 1000);
      expect(next).toBeGreaterThan(value);
      value = next;
    }
  });

  it("slows down while the running step runs over", () => {
    const atStart = nextProgress(50, steps, expected, 1000, 0.5, false, 1000) - 50;
    const overrun = nextProgress(50, steps, expected, 100000, 0.5, false, 100000) - 50;
    expect(overrun).toBeGreaterThan(0);
    expect(overrun).toBeLessThan(atStart);
  });

  it("crosses at most three step widths in one second", () => {
    const many = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) =>
      step(id, id === "a" ? "current" : "pending"),
    );
    const map = Object.fromEntries(many.map((item) => [item.id, 1000]));
    let value = 1;
    for (let frame = 0; frame < 60; frame += 1) {
      value = nextProgress(value, many, map, 0, 1 / 60, false, 0);
    }
    expect(value - 1).toBeLessThanOrEqual(3 * (95 / 10) + 0.5);
  });

  it("does not jump when a step finishes early", () => {
    const before = [step("a", "current"), step("b", "pending")];
    const after = [step("a", "done"), step("b", "current")];
    const value = 40;
    const nextBefore = nextProgress(value, before, expected, 4000, 1 / 60, false, 4000);
    const nextAfter = nextProgress(value, after, expected, 0, 1 / 60, false, 4000);
    expect(nextAfter - value).toBeLessThan(3 * (95 / 2) / 60 + 0.1);
    expect(Math.abs(nextAfter - nextBefore)).toBeLessThan(3 * (95 / 2) / 60 + 0.1);
  });

  it("follows the timeline with reduced motion", () => {
    expect(nextProgress(10, steps, expected, 5000, 1 / 60, true, 5000)).toBe(
      progressAtTime(steps, expected, 5000, 5000),
    );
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

describe("source defaults", () => {
  it("starts an Instagram import much slower than a recipe page", () => {
    const instagramPlan = [
      "meta",
      "captions",
      "audio",
      "sound",
      "video",
      "frames",
      "slides",
      "cover",
      "speech",
      "extract",
      "save",
    ];
    const instagram = instagramPlan.reduce((sum, id) => sum + defaultStepMs(id, "instagram"), 0);
    const website = ["fetch", "read", "extract", "save"].reduce(
      (sum, id) => sum + defaultStepMs(id, "website"),
      0,
    );
    expect(instagram).toBeGreaterThan(website * 2);
  });

  it("takes the source average over the shared default", () => {
    expect(defaultStepMs("audio", "instagram")).toBeGreaterThan(
      defaultStepMs("audio", "website"),
    );
  });

  it("labels every source", () => {
    for (const source of [
      "instagram",
      "tiktok",
      "youtube",
      "website",
      "video-url",
      "video-file",
      "photo",
      "pdf",
      "audio",
      "text",
    ] as const) {
      expect(SOURCE_LABELS[source].length).toBeGreaterThan(0);
    }
  });

  it("formats the expected time without decimals", () => {
    expect(formatDuration(40_000)).toBe("40 s");
    expect(formatDuration(65_000)).toBe("1:05 min");
  });
});
