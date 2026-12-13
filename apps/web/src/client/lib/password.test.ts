import { describe, expect, it } from "vitest";
import { estimatePassword, loadPasswordChecker, PASSWORD_MIN_LENGTH } from "./password";

const checker = loadPasswordChecker();

describe("password rules", () => {
  it("counts characters before the checker is ready", () => {
    const short = estimatePassword("kurz", null);
    expect(short.longEnough).toBe(false);
    expect(short.score).toBeNull();
    expect(short.ready).toBe(false);

    const long = estimatePassword("abcdefghij", null);
    expect(long.longEnough).toBe(true);
    expect(long.ready).toBe(false);
  });

  it("refuses a short password even when it is random", async () => {
    const verdict = estimatePassword("x7#Qv!2mL", await checker);
    expect(verdict.longEnough).toBe(false);
    expect(verdict.ready).toBe(false);
  });

  it("refuses a long password that is easy to guess", async () => {
    const verdict = estimatePassword("1234567890", await checker);
    expect(verdict.longEnough).toBe(true);
    expect(verdict.score).toBe(0);
    expect(verdict.strongEnough).toBe(false);
    expect(verdict.ready).toBe(false);
    expect(verdict.hint).toBeTruthy();
  });

  it("accepts a passphrase of three words", async () => {
    const verdict = estimatePassword("Korrekt-Pferd-Batterie", await checker);
    expect(verdict.longEnough).toBe(true);
    expect(verdict.strongEnough).toBe(true);
    expect(verdict.ready).toBe(true);
    expect(verdict.label).toBe("Sehr stark");
    expect(verdict.tone).toBe("sage");
  });

  it("counts the name of the person against the password", async () => {
    const verdict = estimatePassword("anna.schmidt", await checker, ["Anna", "Schmidt"]);
    expect(verdict.ready).toBe(false);
    expect(verdict.score).toBeLessThan(2);
  });

  it("names the shortest accepted length in the copy", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(10);
  });
});
