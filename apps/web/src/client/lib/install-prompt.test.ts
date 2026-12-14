import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Memory-only storage, so the module sees a real Storage shape. */
function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
}

let local: ReturnType<typeof fakeStorage>;
let session: ReturnType<typeof fakeStorage>;

async function load() {
  vi.resetModules();
  return import("./install-prompt");
}

beforeEach(() => {
  local = fakeStorage();
  session = fakeStorage();
  vi.stubGlobal("window", { localStorage: local, sessionStorage: session });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const CHROME = {
  offered: true,
  standalone: false,
  installed: false,
  inApp: false,
  ios: false,
  iosOtherBrowser: false,
};

describe("when to ask", () => {
  it("asks when the browser holds its install window", async () => {
    const prompt = await load();
    expect(prompt.shouldAskToInstall(CHROME)).toBe(true);
  });

  it("stays quiet when the browser offers no window", async () => {
    const prompt = await load();
    expect(prompt.shouldAskToInstall({ ...CHROME, offered: false })).toBe(false);
  });

  it("asks on Safari, which has no window and needs the steps", async () => {
    const prompt = await load();
    const safari = { ...CHROME, offered: false, ios: true };
    expect(prompt.shouldAskToInstall(safari)).toBe(true);
    expect(prompt.shouldAskToInstall({ ...safari, iosOtherBrowser: true })).toBe(false);
  });

  it("stays quiet in an app, in the installed app, and after an install", async () => {
    const prompt = await load();
    expect(prompt.shouldAskToInstall({ ...CHROME, inApp: true })).toBe(false);
    expect(prompt.shouldAskToInstall({ ...CHROME, standalone: true })).toBe(false);
    expect(prompt.shouldAskToInstall({ ...CHROME, installed: true })).toBe(false);
  });
});

describe("how long an answer holds", () => {
  it("starts with no answer", async () => {
    const prompt = await load();
    expect(prompt.installPromptDismissed()).toBe(false);
  });

  it("keeps „Später“ for the visit and asks again on the next one", async () => {
    const prompt = await load();
    prompt.postponeInstallPrompt();
    expect(prompt.installPromptDismissed()).toBe(true);

    session.clear();
    expect(prompt.installPromptDismissed()).toBe(false);
  });

  it("keeps „Nicht mehr anzeigen“ across visits", async () => {
    const prompt = await load();
    prompt.silenceInstallPrompt();
    expect(prompt.installPromptSilenced()).toBe(true);

    session.clear();
    expect(prompt.installPromptDismissed()).toBe(true);
  });

  it("answers nothing when the browser refuses storage", async () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
      get sessionStorage() {
        throw new Error("blocked");
      },
    });
    const prompt = await load();
    expect(prompt.installPromptDismissed()).toBe(false);
    expect(() => prompt.silenceInstallPrompt()).not.toThrow();
  });
});

describe("where to ask", () => {
  it("asks on the usual screens", async () => {
    const prompt = await load();
    expect(prompt.installPromptAllowedOn("/")).toBe(true);
    expect(prompt.installPromptAllowedOn("/rezept/abc")).toBe(true);
    expect(prompt.installPromptAllowedOn("/einstellungen")).toBe(true);
  });

  it("stays off the install page and the screens with one job", async () => {
    const prompt = await load();
    for (const path of [
      "/installieren",
      "/app",
      "/rezept/abc/kochen",
      "/rezept/abc/drucken",
      "/teilen",
      "/e/ABC123",
    ]) {
      expect(prompt.installPromptAllowedOn(path), path).toBe(false);
    }
  });
});
