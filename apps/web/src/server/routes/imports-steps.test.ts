import { describe, expect, it } from "vitest";
import { buildSteps } from "./imports";

const created = new Date("2026-12-01T10:00:00Z");
const averages = { queue: 2200, fetch: 2400, read: 700, extract: 12000, save: 400 };
const plan = ["fetch", "read", "extract", "save"];

const track = (patch: Partial<Parameters<typeof buildSteps>[2]> = {}) => ({
  plan,
  current: null,
  startedAt: null,
  done: {},
  skipped: [],
  ...patch,
});

describe("buildSteps", () => {
  it("starts with the queue while the job waits", () => {
    const { steps, stepStartedAt } = buildSteps("queued", 1, track(), null, null, averages, created);
    expect(steps[0]).toMatchObject({ id: "queue", status: "current", ms: null, averageMs: 4400 });
    expect(steps[1]).toMatchObject({ id: "fetch", status: "pending", averageMs: 2400 });
    expect(stepStartedAt).toBe(created.toISOString());
  });

  it("marks done steps with the measured time and the running one as current", () => {
    const startedAt = Date.parse("2026-12-01T10:00:05Z");
    const { steps, stepStartedAt } = buildSteps(
      "understanding",
      null,
      track({ current: "read", startedAt, done: { fetch: 2100 } }),
      { waitMs: 1800 },
      null,
      averages,
      created,
    );
    expect(steps[0]).toMatchObject({ id: "queue", status: "done", ms: 1800 });
    expect(steps[1]).toMatchObject({ id: "fetch", status: "done", ms: 2100 });
    expect(steps[2]).toMatchObject({ id: "read", status: "current", ms: null });
    expect(steps[3]).toMatchObject({ id: "extract", status: "pending" });
    expect(stepStartedAt).toBe(new Date(startedAt).toISOString());
  });

  it("marks every unstarted step skipped once the draft is ready", () => {
    const { steps } = buildSteps(
      "needs_review",
      null,
      track({ done: { fetch: 2100, read: 600 } }),
      { waitMs: 1800 },
      null,
      averages,
      created,
    );
    expect(steps.filter((step) => step.status === "skipped").map((step) => step.id)).toEqual([
      "extract",
      "save",
    ]);
  });

  it("shows no current step after a failure", () => {
    const { steps } = buildSteps(
      "failed",
      null,
      track({ current: "extract", done: { fetch: 2100 } }),
      { waitMs: 1800 },
      null,
      averages,
      created,
    );
    expect(steps.find((step) => step.status === "current")).toBeUndefined();
    expect(steps.at(-1)?.status).toBe("skipped");
  });

  it("keeps a step that ran and was also skipped as done", () => {
    const { steps } = buildSteps(
      "understanding",
      null,
      track({ current: "extract", done: { sound: 0 }, skipped: ["sound"], plan: ["sound", "extract"] }),
      null,
      null,
      averages,
      created,
    );
    expect(steps.find((step) => step.id === "sound")).toMatchObject({ status: "done", ms: 0 });
  });

  it("falls back to the four worker states for a job without a track", () => {
    const { steps } = buildSteps(
      "fetching",
      null,
      null,
      { waitMs: 1900 },
      null,
      averages,
      created,
    );
    expect(steps.map((step) => step.id)).toEqual(["queue", "fetch", "normalize", "understand"]);
    expect(steps.map((step) => step.status)).toEqual(["done", "current", "pending", "pending"]);
  });
});
