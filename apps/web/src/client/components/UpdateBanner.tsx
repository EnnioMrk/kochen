import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "./ui";
import { useMe } from "../lib/session";
import { fetchLiveAssets, isStale, runningAssets } from "../lib/version";
import { askWorkerToTakeOver } from "../lib/sw";

const CHECK_MS = 5 * 60_000;

/**
 * A loaded page keeps its bundle until it reloads. This strip appears when a
 * newer build is live, and the button loads it. The check runs on a timer and
 * when the app returns to the foreground, so a phone that slept all night
 * sees the new version on the next look.
 */
export function UpdateBanner() {
  const me = useMe();
  const [stale, setStale] = useState(false);
  const [applying, setApplying] = useState(false);

  /* The session answer already carries the live file names. No second request
     is needed when the page opens. */
  useEffect(() => {
    const live = me.data?.assets;
    if (!live || live.length === 0) return;
    if (isStale(runningAssets(document), live)) setStale(true);
  }, [me.data?.assets]);

  useEffect(() => {
    let stopped = false;
    const running = runningAssets(document);
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const live = await fetchLiveAssets().catch(() => null);
      if (!stopped && isStale(running, live)) setStale(true);
    };

    const timer = window.setInterval(() => void check(), CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    const onOnline = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  if (!stale) return null;

  const apply = async () => {
    setApplying(true);
    try {
      // Fetch the service worker script too, then load the new shell.
      const registration = await navigator.serviceWorker?.getRegistration();
      await registration?.update();
      // The new worker waits by default, so an open page keeps its files.
      askWorkerToTakeOver(registration);
    } catch {
      // A failed update check must not block the reload.
    }
    window.location.reload();
  };

  return (
    <div
      role="status"
      /* Sticky under the header, not over it: the header keeps its place and
         the strip sits in the same column, so neither hides the other. */
      className="sticky z-30 border-b border-brand/20 bg-paper shadow-sm"
      style={{ top: "calc(4rem + var(--safe-top, 0px))" }}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 sm:px-6">
        <RefreshCw className="size-4 shrink-0 text-brand" aria-hidden />
        <p className="min-w-0 flex-1 text-sm text-ink">
          Eine neue Version ist verfügbar.
        </p>
        <Button size="sm" loading={applying} onClick={() => void apply()}>
          Neu laden
        </Button>
      </div>
    </div>
  );
}
