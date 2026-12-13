import { afterEach, describe, expect, it, vi } from "vitest";
import { askWorkerToTakeOver, clearOfflineCaches, serviceWorkerUrl, SW_VERSION } from "./sw";

function docWithEntry(src: string): Document {
  return {
    querySelector: () => ({ getAttribute: () => src }),
  } as unknown as Document;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("serviceWorkerUrl", () => {
  it("carries the version and the entry build hash", () => {
    expect(serviceWorkerUrl(docWithEntry("/assets/index-BLQZfi02.js"))).toBe(
      `/sw.js?v=${SW_VERSION}-BLQZfi02`,
    );
  });

  it("falls back to the version when the page has no built entry", () => {
    expect(serviceWorkerUrl(null)).toBe(`/sw.js?v=${SW_VERSION}`);
    expect(serviceWorkerUrl(docWithEntry("/src/client/main.tsx"))).toBe(`/sw.js?v=${SW_VERSION}`);
  });
});

describe("cache messages", () => {
  it("clears account data and photos on sign-out", () => {
    const postMessage = vi.fn();
    vi.stubGlobal("navigator", { serviceWorker: { controller: { postMessage } } });
    clearOfflineCaches();
    expect(postMessage).toHaveBeenCalledWith({ type: "clear-api-cache" });
    expect(postMessage).toHaveBeenCalledWith({ type: "clear-image-cache" });
  });

  it("lets a waiting worker take over", () => {
    const postMessage = vi.fn();
    askWorkerToTakeOver({ waiting: { postMessage } } as unknown as ServiceWorkerRegistration);
    expect(postMessage).toHaveBeenCalledWith({ type: "skip-waiting" });
  });
});
