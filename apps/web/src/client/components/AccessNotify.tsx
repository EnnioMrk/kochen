import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { Button } from "./ui";
import { accessPushKey, subscribeAccessPush, unsubscribeAccessPush } from "../lib/platform";
import { serviceWorkerUrl } from "../lib/sw";

type State = "checking" | "off" | "on" | "unsupported" | "blocked" | "unavailable" | "busy";

function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let index = 0; index < raw.length; index += 1) out[index] = raw.charCodeAt(index);
  return out;
}

/**
 * One switch for the wait: when the door opens, this browser says so. It sits
 * next to the promise of a mail, never in place of it.
 */
export function AccessNotify() {
  const [state, setState] = useState<State>("checking");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (
        typeof window === "undefined" ||
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        if (alive) setState("unsupported");
        return;
      }
      try {
        const key = await accessPushKey();
        if (!alive) return;
        if (!key.enabled || !key.publicKey) {
          setState("unavailable");
          return;
        }
        if (window.Notification.permission === "denied") {
          setState("blocked");
          return;
        }
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        if (alive) setState(subscription ? "on" : "off");
      } catch {
        if (alive) setState("unavailable");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function enable() {
    setError(null);
    setState("busy");
    try {
      const key = await accessPushKey();
      if (!key.enabled || !key.publicKey) {
        setState("unavailable");
        return;
      }
      const permission = await window.Notification.requestPermission();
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
          applicationServerKey: urlBase64ToUint8Array(key.publicKey),
        }));
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error("incomplete");
      await subscribeAccessPush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
      setState("on");
    } catch {
      setError("Die Benachrichtigung konnte nicht eingeschaltet werden. Die E-Mail kommt trotzdem.");
      setState("off");
    }
  }

  async function disable() {
    setError(null);
    setState("busy");
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await unsubscribeAccessPush(subscription.endpoint).catch(() => undefined);
        await subscription.unsubscribe().catch(() => undefined);
      }
      setState("off");
    } catch {
      setError("Die Benachrichtigung konnte nicht ausgeschaltet werden.");
      setState("on");
    }
  }

  if (state === "unavailable" || state === "checking") return null;

  const text =
    state === "on"
      ? "Die Benachrichtigung ist an. Du hörst von diesem Browser, sobald der Zugang frei ist."
      : state === "blocked"
        ? "Der Browser blockiert Benachrichtigungen. Erlaube sie in den Einstellungen. Die E-Mail kommt so oder so."
        : state === "unsupported"
          ? "Dieser Browser kann keine Benachrichtigungen zeigen. Die E-Mail kommt so oder so."
          : "Zusätzlich zur E-Mail kannst du hier eine Benachrichtigung bekommen, sobald dein Zugang frei ist.";

  return (
    <div className="rounded-xl border border-line bg-surface/60 px-4 py-3">
      <div className="flex items-start gap-2.5">
        {state === "on" ? (
          <Bell className="mt-0.5 size-4 shrink-0 text-sage" />
        ) : (
          <BellOff className="mt-0.5 size-4 shrink-0 text-ink-soft" />
        )}
        <div className="min-w-0 space-y-2">
          <p className="text-sm leading-relaxed text-ink-soft">{text}</p>
          {state === "off" && (
            <Button size="sm" variant="secondary" onClick={() => void enable()}>
              Benachrichtigung einschalten
            </Button>
          )}
          {state === "on" && (
            <Button size="sm" variant="ghost" onClick={() => void disable()}>
              Ausschalten
            </Button>
          )}
          {state === "busy" && (
            <Button size="sm" variant="secondary" loading>
              Wird eingerichtet
            </Button>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <p className="text-xs leading-relaxed text-ink-soft">
            Auf dem iPhone geht das nur, wenn die Seite zum Home-Bildschirm hinzugefügt ist.
          </p>
        </div>
      </div>
    </div>
  );
}
