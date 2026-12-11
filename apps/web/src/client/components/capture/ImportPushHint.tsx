import { useEffect, useState } from "react";
import { BellOff, BellRing } from "lucide-react";
import { api } from "../../lib/api";
import { useMe } from "../../lib/session";
import { serviceWorkerUrl } from "../../lib/sw";

type HintState = "checking" | "on" | "off" | "blocked" | "unsupported";

function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

/**
 * Tell the member that the import survives a closed app, but only when a
 * notification can reach them. Without push, ask for it right here instead of
 * sending them to the settings page.
 */
export function ImportPushHint() {
  const me = useMe();
  const [state, setState] = useState<HintState>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supported =
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    if (!supported) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("blocked");
      return;
    }
    void (async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        if (!cancelled) setState(subscription ? "on" : "off");
      } catch {
        if (!cancelled) setState("off");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const publicKey = me.data?.push.publicKey;
      if (!publicKey) throw new Error("push_key_missing");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState("blocked");
        return;
      }
      const registration = await navigator.serviceWorker.register(serviceWorkerUrl());
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error("subscription_incomplete");
      }
      await api("/api/push/subscribe", {
        method: "POST",
        body: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
      });
      await api("/api/push/setting", { method: "PATCH", body: { enabled: true } });
      setState("on");
    } catch {
      setError("Benachrichtigungen konnten nicht aktiviert werden. Bitte versuche es erneut.");
    } finally {
      setBusy(false);
    }
  };

  if (state === "checking") return null;

  const Icon = state === "on" ? BellRing : BellOff;

  return (
    <div className="mt-3 flex items-start gap-2 border-t border-line pt-3 text-xs leading-relaxed text-ink-soft">
      <Icon
        className={state === "on" ? "mt-0.5 size-3.5 shrink-0 text-brand" : "mt-0.5 size-3.5 shrink-0"}
        aria-hidden
      />
      <div className="min-w-0">
        {state === "on" && (
          <p>Du kannst die App schließen. Wir melden uns, wenn der Entwurf fertig ist.</p>
        )}
        {state === "off" && (
          <p>
            Du kannst die App schließen, sobald Benachrichtigungen aktiviert sind.{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => void enable()}
              className="font-medium text-brand underline-offset-4 hover:underline disabled:opacity-60"
            >
              {busy ? "Wird aktiviert …" : "Benachrichtigungen aktivieren"}
            </button>
          </p>
        )}
        {state === "blocked" && (
          <p>
            Benachrichtigungen sind blockiert. Erlaube sie in den Einstellungen des Browsers, dann
            kannst du die App schließen.
          </p>
        )}
        {state === "unsupported" && (
          <p>
            Dieser Browser kann keine Benachrichtigungen senden. Lass die App geöffnet, bis der
            Entwurf fertig ist.
          </p>
        )}
        {error && <p className="mt-1 text-danger">{error}</p>}
      </div>
    </div>
  );
}
