/**
 * The worker URL carries a version. Cloudflare keeps `/sw.js` for four hours
 * and overrides the origin `no-cache`, so a new URL is the only way to make a
 * new worker reach a browser on the next load.
 *
 * Bump SW_VERSION whenever `public/sw.js` changes.
 */
export const SW_VERSION = "7";

export function serviceWorkerUrl(): string {
  return `/sw.js?v=${SW_VERSION}`;
}

/** Drop cached photos when the account signs out. */
export function clearImageCache(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.controller?.postMessage({ type: "clear-image-cache" });
}
