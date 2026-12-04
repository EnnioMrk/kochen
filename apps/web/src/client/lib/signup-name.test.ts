import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSignupName, readSignupName, saveSignupName } from "./signup-name";

const store = new Map<string, string>();

vi.stubGlobal("localStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
  removeItem: (key: string) => store.delete(key),
});

beforeEach(() => store.clear());

describe("signup name draft", () => {
  it("reads the pair for the same address in any case", () => {
    saveSignupName(" Anna@Example.test ", "  Anna ", " Beispiel  ");
    expect(readSignupName("anna@example.test")).toEqual({ firstName: "Anna", lastName: "Beispiel" });
  });

  it("keeps names apart per address", () => {
    saveSignupName("anna@example.test", "Anna", "Beispiel");
    saveSignupName("bert@example.test", "Bert", "Muster");
    expect(readSignupName("bert@example.test")).toEqual({ firstName: "Bert", lastName: "Muster" });
    expect(readSignupName("anna@example.test")).toEqual({ firstName: "Anna", lastName: "Beispiel" });
  });

  it("clears the draft after the rezeptor name is saved", () => {
    saveSignupName("anna@example.test", "Anna", "Beispiel");
    clearSignupName("anna@example.test");
    expect(readSignupName("anna@example.test")).toBeNull();
  });

  it("ignores a broken draft", () => {
    store.set("rezeptor.signupName:anna@example.test", "not json");
    expect(readSignupName("anna@example.test")).toBeNull();
  });
});
