import { describe, expect, it } from "vitest";
import { runEval } from "./eval-import";

/**
 * The 50 saved pages are the regression set of the import evaluation. A change
 * to a parser, the normalizer or a prompt shape must keep every case green and
 * must not fall under the saved baseline.
 */
describe("import evaluation", () => {
  it("keeps every saved case and the baseline", () => {
    const result = runEval();
    const failing = result.results
      .filter((entry) => !entry.ok)
      .map((entry) => `${entry.n} ${entry.domain}: ${entry.fails.join("; ")}`);
    expect(failing).toEqual([]);
    expect(result.total).toBe(50);
    expect(result.passed).toBeGreaterThanOrEqual(result.baseline.passed);
  });
});
