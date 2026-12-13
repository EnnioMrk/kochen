import { describe, expect, it } from "vitest";
import { estimatePassword, loadPasswordChecker, PASSWORD_MIN_SCORE } from "./password";

const checker = loadPasswordChecker();

describe("password rules", () => {
  it("has no score before the checker is ready", () => {
    const verdict = estimatePassword("abcdefghij", null);
    expect(verdict.score).toBeNull();
    expect(verdict.strongEnough).toBe(false);
  });

  it("refuses a password that is easy to guess", async () => {
    const verdict = estimatePassword("1234567890", await checker);
    expect(verdict.score).toBe(0);
    expect(verdict.strongEnough).toBe(false);
    expect(verdict.hint).toBeTruthy();
  });

  it("accepts a passphrase of three words", async () => {
    const verdict = estimatePassword("Korrekt-Pferd-Batterie", await checker);
    expect(verdict.strongEnough).toBe(true);
    expect(verdict.label).toBe("Sehr stark");
    expect(verdict.tone).toBe("sage");
  });

  it("accepts a short password of medium strength", async () => {
    const verdict = estimatePassword("T7!vq#2L", await checker);
    expect(verdict.score).toBeGreaterThanOrEqual(PASSWORD_MIN_SCORE);
    expect(verdict.strongEnough).toBe(true);
  });

  it("counts the name of the person against the password", async () => {
    const verdict = estimatePassword("anna.schmidt", await checker, ["Anna", "Schmidt"]);
    expect(verdict.strongEnough).toBe(false);
    expect(verdict.score).toBeLessThan(PASSWORD_MIN_SCORE);
  });

  it("asks for medium strength", () => {
    expect(PASSWORD_MIN_SCORE).toBe(2);
  });
});
