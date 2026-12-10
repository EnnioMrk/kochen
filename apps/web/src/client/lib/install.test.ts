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

function fakeNavigator(userAgent: string, platform = "iPhone") {
  vi.stubGlobal("navigator", { userAgent, platform, maxTouchPoints: 5 });
}

const IPHONE_SAFARI_18 =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

describe("where the page runs", () => {
  it("names the chat app that opened a shared link", async () => {
    const install = await load();
    fakeNavigator(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0.0",
    );
    expect(install.inAppBrowser()).toBe("Instagram");
    expect(install.otherIosBrowser()).toBeNull();
  });

  it("keeps Safari itself free of a false alarm", async () => {
    const install = await load();
    fakeNavigator(IPHONE_SAFARI_18);
    expect(install.inAppBrowser()).toBeNull();
    expect(install.otherIosBrowser()).toBeNull();
  });

  it("names the iOS browser that cannot add a page", async () => {
    const install = await load();
    fakeNavigator(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    );
    expect(install.otherIosBrowser()).toBe("Chrome");
  });

  it("reads the iOS version from the phone agent and from Safari on iPad", async () => {
    const install = await load();
    fakeNavigator(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.1 Mobile/15E148 Safari/604.1",
    );
    expect(install.iosMajorVersion()).toBe(27);

    fakeNavigator(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
      "MacIntel",
    );
    expect(install.iosMajorVersion()).toBe(26);
  });

  it("leaves the version unknown on a device that does not report it", async () => {
    const install = await load();
    fakeNavigator(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Linux x86_64",
    );
    expect(install.iosMajorVersion()).toBeNull();
  });
});
