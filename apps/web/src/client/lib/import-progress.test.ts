import { describe, expect, it } from "vitest";
import type { ImportStep } from "@rezeptor/contracts";
import {
  SOURCE_LABELS,
  advance,
  buildSchedule,
  clampValue,
  defaultStepMs,
  expectedTotalMs,
  formatDuration,
  formatStepMs,
  nextDisplay,
  scheduleTarget,
  stepLabel,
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
    expect(stepWeight(step("audio", "skipped", null, 9000), "instagram")).toBe(0);
  });

  it("uses the measured time of a done step, never below its average", () => {
    expect(stepWeight(step("extract", "done", 18000, 12000), "website")).toBe(18000);
    expect(stepWeight(step("extract", "done", 2000, 12000), "website")).toBe(12000);
  });

  it("keeps a fast done step at the share the bar already showed", () => {
    // No history: the website guess for extract is 11 s, so the bar may have
    // shown 96 % of it. The step must not shrink the total below that.
    expect(stepWeight(step("extract", "done", 2000, null), "website")).toBeCloseTo(10560, 0);
  });

  it("uses the average for the current and pending steps", () => {
    expect(stepWeight(step("speech", "current", null, 11000), "youtube")).toBe(11000);
    expect(stepWeight(step("speech", "pending", null, 11000), "youtube")).toBe(11000);
  });

  it("has a first-run guess when no average exists", () => {
    expect(stepWeight(step("captions", "pending"), "instagram")).toBeGreaterThan(0);
    expect(stepWeight(step("unknown", "pending"), "website")).toBe(2000);
  });
});

describe("buildSchedule", () => {
  it("gives every step a time slice and a bar slice", () => {
    const steps = [step("fetch", "pending"), step("extract", "pending")];
    const schedule = buildSchedule(steps, { fetch: 10000, extract: 10000 });
    expect(schedule.totalMs).toBe(20000);
    expect(schedule.timeStart).toEqual([0, 10000]);
    expect(schedule.barStart[0]).toBe(1);
    expect(schedule.barStart[1]).toBeCloseTo(48.5, 5);
    expect(schedule.barEnd[1]).toBeCloseTo(96, 5);
  });

  it("still works when every expected time is zero", () => {
    const schedule = buildSchedule([step("save", "pending")], { save: 0 });
    expect(schedule.totalMs).toBeGreaterThan(0);
    expect(schedule.barEnd[0]).toBeCloseTo(96, 5);
  });
});

describe("scheduleTarget", () => {
  const twoSteps = () => [step("fetch", "pending"), step("extract", "pending")];
  const schedule = () => buildSchedule(twoSteps(), { fetch: 10000, extract: 10000 });

  it("starts at the base", () => {
    const steps = twoSteps().map((item, index) =>
      index === 0 ? { ...item, status: "current" as const } : item,
    );
    expect(scheduleTarget(steps, schedule(), 0)).toBeCloseTo(1, 5);
  });

  it("moves at a steady rate toward the end of the running step", () => {
    const steps = [step("fetch", "current"), step("extract", "pending")];
    const half = scheduleTarget(steps, schedule(), 5000);
    const quarter = scheduleTarget(steps, schedule(), 2500);
    expect(half).toBeGreaterThan(quarter);
    expect(half).toBeCloseTo(1 + 47.5 * 0.5 * 0.99, 3);
  });

  it("does not jump when the step finishes early", () => {
    const before = [step("fetch", "current"), step("extract", "pending")];
    const after = [step("fetch", "done", 4000), step("extract", "current")];
    expect(scheduleTarget(after, schedule(), 4000)).toBeCloseTo(
      scheduleTarget(before, schedule(), 4000),
      5,
    );
  });

  it("keeps moving while late but never enters the next step", () => {
    const steps = [step("fetch", "current"), step("extract", "pending")];
    const early = scheduleTarget(steps, schedule(), 20000);
    const late = scheduleTarget(steps, schedule(), 45000);
    const end = buildSchedule(twoSteps(), { fetch: 10000, extract: 10000 }).barEnd[0]!;
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(end);
  });

  it("reaches the top of the bar at the expected total", () => {
    const steps = [step("fetch", "done", 9000), step("extract", "done", 11000)];
    expect(scheduleTarget(steps, schedule(), 20000)).toBeGreaterThan(94);
  });

  it("falls at most three steps behind the running step", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const steps = ids.map((id, index) => step(id, index === 8 ? "current" : index < 8 ? "done" : "pending"));
    const expected = Object.fromEntries(ids.map((id) => [id, 10000]));
    const plan = buildSchedule(steps, expected);
    expect(scheduleTarget(steps, plan, 1000)).toBeGreaterThanOrEqual(plan.barStart[5]! - 0.001);
  });

  it("never leaves the bar range", () => {
    const steps = [step("fetch", "current"), step("extract", "pending")];
    for (const elapsed of [0, 1, 10000, 100000, 1000000]) {
      const value = scheduleTarget(steps, schedule(), elapsed);
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(96);
    }
  });

  it("stays smooth when every step finishes early", () => {
    const ids = ["a", "b", "c", "d"];
    const expected = Object.fromEntries(ids.map((id) => [id, 10000]));
    const plan = buildSchedule(ids.map((id) => step(id, "pending")), expected);
    let last = 0;
    for (let time = 0; time <= 40000; time += 250) {
      const actual = Math.min(3, Math.floor(time / 2500));
      const steps = ids.map((id, index) =>
        step(id, index < actual ? "done" : index === actual ? "current" : "pending"),
      );
      const value = scheduleTarget(steps, plan, time);
      expect(value).toBeGreaterThanOrEqual(last);
      expect(value - last).toBeLessThan(2);
      last = value;
    }
  });

  it("crosses at most three step starts when the state jumps ahead", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const expected = Object.fromEntries(ids.map((id) => [id, 10000]));
    const steps = ids.map((id, index) =>
      step(id, index < 8 ? "done" : index === 8 ? "current" : "pending"),
    );
    const plan = buildSchedule(steps, expected);
    const target = scheduleTarget(steps, plan, 1000);
    expect(target).toBeGreaterThanOrEqual(plan.barStart[5]! - 0.001);
    expect(target).toBeLessThan(plan.barStart[6]!);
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

describe("nextDisplay", () => {
  it("crosses at most three step widths in one second", () => {
    let value = 10;
    for (let frame = 0; frame < 60; frame += 1) {
      value = nextDisplay(value, 80, 1 / 60, 10);
    }
    expect(value - 10).toBeLessThanOrEqual(3 * (95 / 10) + 0.5);
    expect(value - 10).toBeGreaterThan(20);
  });

  it("reaches a near target without overshooting", () => {
    let value = 40;
    for (let frame = 0; frame < 600; frame += 1) {
      value = nextDisplay(value, 58, 1 / 60, 10);
    }
    expect(value).toBeGreaterThan(57.5);
    expect(value).toBeLessThanOrEqual(58);
  });

  it("never moves backwards", () => {
    expect(nextDisplay(30, 20, 0.05, 10)).toBe(30);
  });

  it("follows the target directly with reduced motion", () => {
    expect(nextDisplay(10, 50, 0.016, 10, true)).toBe(50);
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
    const instagram = instagramPlan.map((id) => step(id, "pending"));
    const website = ["fetch", "read", "extract", "save"].map((id) => step(id, "pending"));
    expect(expectedTotalMs(instagram, "instagram")).toBeGreaterThan(
      expectedTotalMs(website, "website") * 2,
    );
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
