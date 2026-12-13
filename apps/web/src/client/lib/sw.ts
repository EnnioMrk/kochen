/**
 * The worker URL carries a version. Cloudflare keeps `/sw.js` for four hours
 * and overrides the origin `no-cache`, so a new URL is the only way to make a
 * new worker reach a browser on the next load.
 *
 * The build hash of the entry script is part of the URL, so every client
 * build asks for its own worker. Bump SW_VERSION whenever this worker file
 * changes on its own.
 */
export const SW_VERSION = "10";

/** The hash in `/assets/index-BLQZfi02.js`, or the fallback version. */
export function entryStamp(doc: Document | null): string {
  if (!doc) return SW_VERSION;
  const src =
    doc.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src") ?? "";
  return src.match(/-([A-Za-z0-9_-]{6,})\.[a-z]+$/)?.[1] ?? SW_VERSION;
}

export function serviceWorkerUrl(doc: Document | null = typeof document === "undefined" ? null : document): string {
  const stamp = entryStamp(doc);
  return stamp === SW_VERSION ? `/sw.js?v=${SW_VERSION}` : `/sw.js?v=${SW_VERSION}-${stamp}`;
}

/** Drop every copy of the account data. Sign-out calls this; the next sign-in
 * starts with no stored answers. */
export function clearOfflineCaches(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const worker = navigator.serviceWorker.controller;
  worker?.postMessage({ type: "clear-api-cache" });
  worker?.postMessage({ type: "clear-image-cache" });
}

/** Ask a waiting worker to take over right before the page reloads. */
export function askWorkerToTakeOver(registration: ServiceWorkerRegistration | null | undefined): void {
  registration?.waiting?.postMessage({ type: "skip-waiting" });
}
