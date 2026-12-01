import { describe, expect, it } from "vitest";
import { JobStepTracker, createImportClock, msSince, traceStep, type StepProgress } from "./timing";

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

describe("JobStepTracker", () => {
  it("reports the plan, the running step and the measured time", async () => {
    const writes: StepProgress[] = [];
    const tracker = new JobStepTracker(async (progress) => {
      writes.push(progress);
    });
    tracker.setPlan(["photos", "convert", "save"]);
    tracker.start("photos");
    tracker.end("photos", 120);
    tracker.start("convert");
    await tracker.flush();

    const last = writes.at(-1);
    expect(last?.plan).toEqual(["photos", "convert", "save"]);
    expect(last?.current).toBe("convert");
    expect(last?.done).toEqual({ photos: 120 });
    expect(tracker.measured()).toEqual({ photos: 120 });
  });

  it("adds repeated runs of the same step", async () => {
    const tracker = new JobStepTracker(async () => undefined);
    tracker.setPlan(["convert"]);
    await tracker.run("convert", async () => undefined);
    await tracker.run("convert", async () => undefined);
    expect(tracker.measured().convert).toBeGreaterThanOrEqual(0);
    expect(tracker.snapshot().done.convert).toBeGreaterThanOrEqual(0);
  });

  it("marks a step that cannot run as skipped", async () => {
    const tracker = new JobStepTracker(async () => undefined);
    tracker.setPlan(["audio", "sound"]);
    tracker.skip("sound");
    expect(tracker.snapshot().skipped).toEqual(["sound"]);
  });

  it("runs a task through the trace helper and ends the step on throw", async () => {
    const tracker = new JobStepTracker(async () => undefined);
    tracker.setPlan(["extract"]);
    await expect(
      traceStep(tracker, "extract", async () => {
        throw new Error("model");
      }),
    ).rejects.toThrow("model");
    expect(tracker.snapshot().done.extract).toBeGreaterThanOrEqual(0);
    await tracker.close();
  });

  it("does nothing without a trace", async () => {
    await expect(traceStep(undefined, "x", () => 42)).resolves.toBe(42);
  });
});
