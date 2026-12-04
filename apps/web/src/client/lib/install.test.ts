import { afterEach, describe, expect, it, vi } from "vitest";

type Handler = (event: unknown) => void;

/** A fake window that keeps the listeners the module adds at import. */
function fakeWindow() {
  const handlers = new Map<string, Handler>();
  vi.stubGlobal("window", {
    addEventListener: (name: string, handler: Handler) => handlers.set(name, handler),
    matchMedia: () => ({ matches: false }),
  });
  return handlers;
}

function promptEvent(outcome: "accepted" | "dismissed") {
  return {
    preventDefault: () => undefined,
    prompt: () => Promise.resolve(),
    userChoice: Promise.resolve({ outcome }),
  };
}

async function load() {
  vi.resetModules();
  return import("./install");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("install prompt", () => {
  it("offers the button only after the browser fires its prompt", async () => {
    const handlers = fakeWindow();
    const install = await load();
    expect(install.installPromptAvailable()).toBe(false);

    handlers.get("beforeinstallprompt")?.(promptEvent("dismissed"));
    expect(install.installPromptAvailable()).toBe(true);
  });

  it("keeps a cancelled prompt spent, so the page shows the steps instead of a dead button", async () => {
    const handlers = fakeWindow();
    const install = await load();
    handlers.get("beforeinstallprompt")?.(promptEvent("dismissed"));

    await expect(install.promptInstall()).resolves.toBe("dismissed");
    expect(install.installPromptAvailable()).toBe(false);
    expect(install.wasPromptSpent()).toBe(true);
    await expect(install.promptInstall()).resolves.toBe("unavailable");
  });

  it("marks the app installed and drops a prompt that is still open", async () => {
    const handlers = fakeWindow();
    const install = await load();
    handlers.get("beforeinstallprompt")?.(promptEvent("accepted"));

    handlers.get("appinstalled")?.({});
    expect(install.installPromptAvailable()).toBe(false);
    expect(install.wasInstalledThisSession()).toBe(true);
  });

  it("forgets the spent prompt on the next page load", async () => {
    const handlers = fakeWindow();
    const first = await load();
    handlers.get("beforeinstallprompt")?.(promptEvent("dismissed"));
    await first.promptInstall();
    expect(first.wasPromptSpent()).toBe(true);

    const second = await load();
    expect(second.wasPromptSpent()).toBe(false);
  });
});
