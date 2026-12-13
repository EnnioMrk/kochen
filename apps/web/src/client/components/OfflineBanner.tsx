import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

function offlineNow(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * The installed app keeps the shell and the last answers, so it still opens
 * without a network. This strip says what still works: reading. A change
 * needs a connection and fails with the connection message.
 */
export function OfflineBanner() {
  const [offline, setOffline] = useState(offlineNow);

  useEffect(() => {
    const update = () => setOffline(offlineNow());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="sticky z-20 border-b border-line bg-brand-soft"
      style={{ top: "calc(4rem + var(--safe-top, 0px))" }}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-1.5 sm:px-6">
        <WifiOff className="size-4 shrink-0 text-brand" aria-hidden />
        <p className="min-w-0 flex-1 text-xs text-ink">
          Offline. Gespeicherte Rezepte bleiben lesbar. Änderungen gehen erst wieder mit Verbindung.
        </p>
      </div>
    </div>
  );
}
