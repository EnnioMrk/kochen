import { describe, expect, it } from "vitest";
import type { ImportEstimate } from "@rezeptor/contracts";
import {
  BANDS,
  PHASES,
  advance,
  bandTarget,
  clampValue,
  formatStepMs,
  phaseExpectedMs,
  phaseFraction,
  phaseOf,
} from "./import-progress";

const estimate: ImportEstimate = {
  waitMs: 4000,
  fetchMs: 7000,
  normalizeMs: 400,
  understandMs: 20000,
  sampleSize: 6,
};

describe("phaseOf", () => {
  it("maps every active state to its phase", () => {
    expect(PHASES.map((phase) => phaseOf(phase as never))).toEqual(PHASES);
  });

  it("returns null once the job leaves the queue", () => {
    expect(phaseOf("needs_review")).toBeNull();
    expect(phaseOf("failed")).toBeNull();
    expect(phaseOf("done")).toBeNull();
  });
});

describe("phaseExpectedMs", () => {
  it("uses the measured median of this member", () => {
    expect(phaseExpectedMs("understanding", "link", estimate)).toBe(20000);
    expect(phaseExpectedMs("queued", "link", estimate, 0)).toBe(4000);
  });

  it("scales the wait by the queue position", () => {
    expect(phaseExpectedMs("queued", "link", estimate, 2)).toBe(12000);
  });

  it("falls back to the first-run guess without history", () => {
    expect(phaseExpectedMs("fetching", "video", null)).toBeGreaterThan(
      phaseExpectedMs("fetching", "text", null),
    );
  });

  it("keeps a floor so a zero measurement does not jump the bar", () => {
    const zero: ImportEstimate = { ...estimate, normalizeMs: 0 };
    expect(phaseExpectedMs("normalizing", "link", zero)).toBeGreaterThanOrEqual(250);
  });
});

describe("phaseFraction", () => {
  it("starts at zero and grows without ever shrinking", () => {
    expect(phaseFraction(0)).toBe(0);
    let last = 0;
    for (let ratio = 0; ratio <= 6; ratio += 0.05) {
      const value = phaseFraction(ratio);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
  });

  it("shows about 92 percent of the phase range at the expected time", () => {
    expect(phaseFraction(1)).toBeCloseTo(0.92, 2);
  });

  it("creeps, but stays below the top of the range", () => {
    expect(phaseFraction(4)).toBeLessThan(1);
    expect(phaseFraction(60)).toBeLessThan(1);
  });
});

describe("bandTarget", () => {
  it("stays inside the phase range", () => {
    for (const phase of PHASES) {
      expect(bandTarget(0, phase, 0)).toBeGreaterThanOrEqual(0);
      expect(bandTarget(100, phase, 1)).toBe(BANDS[phase].to);
    }
  });

  it("never moves back below a value already shown", () => {
    expect(bandTarget(70, "understanding", 0)).toBe(70);
    expect(bandTarget(70, "understanding", 1)).toBe(BANDS.understanding.to);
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
  it("stays inside the phase range", () => {
    expect(clampValue(10, "understanding", 200)).toBe(BANDS.understanding.to);
    expect(clampValue(10, "fetching", 20)).toBe(20);
  });

  it("keeps the shown value after a retry to an earlier step", () => {
    expect(clampValue(80, "queued", 10)).toBe(80);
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
