import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Download, X } from "lucide-react";
import { Button, IconButton } from "./ui";
import { BrandMark } from "./Brand";
import {
  inAppBrowser,
  installPromptAvailable,
  isIosDevice,
  isStandalone,
  otherIosBrowser,
  promptInstall,
  subscribeInstall,
  wasInstalledThisSession,
} from "../lib/install";
import {
  installPromptAllowedOn,
  installPromptDismissed,
  postponeInstallPrompt,
  shouldAskToInstall,
  silenceInstallPrompt,
} from "../lib/install-prompt";

/** Long enough to read the page before a card asks for an answer. */
const DELAY_MS = 4000;

/**
 * Asks a visitor to put Rezeptor on the home screen or into the app menu.
 *
 * The card sits above the content and never blocks it. „Später" keeps it away
 * for the rest of the visit; „Nicht mehr anzeigen" keeps it away for good.
 */
export function InstallPrompt() {
  const location = useLocation();
  const navigate = useNavigate();
  const offered = useSyncExternalStore(subscribeInstall, installPromptAvailable, () => false);
  const installed = useSyncExternalStore(subscribeInstall, wasInstalledThisSession, () => false);
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const ios = isIosDevice();
  const ask =
    ready &&
    !closed &&
    installed === false &&
    installPromptAllowedOn(location.pathname) &&
    !installPromptDismissed() &&
    shouldAskToInstall({
      offered,
      standalone: isStandalone(),
      installed,
      inApp: inAppBrowser() !== null,
      ios,
      iosOtherBrowser: ios && otherIosBrowser() !== null,
    });

  if (!ask) return null;

  const later = () => {
    postponeInstallPrompt();
    setClosed(true);
  };

  const never = () => {
    silenceInstallPrompt();
    setClosed(true);
  };

  const install = async () => {
    // Safari has no install window, so the steps are the only way there.
    if (ios) {
      navigate("/installieren");
      return;
    }
    setBusy(true);
    const outcome = await promptInstall();
    setBusy(false);
    setClosed(true);
    // The window can be gone by now. The page that explains the steps stays.
    if (outcome === "unavailable") navigate("/installieren");
  };

  return (
    <section
      role="region"
      aria-label="Rezeptor als App installieren"
      className="fixed inset-x-3 bottom-[calc(4.75rem+var(--safe-bottom))] z-[45] mx-auto max-w-md animate-[step-in_240ms_ease-out] rounded-2xl border border-line bg-surface/95 p-4 shadow-xl backdrop-blur-md md:bottom-[calc(4.5rem+var(--safe-bottom))] md:right-[calc(1.5rem+var(--safe-right))] md:left-auto md:mx-0"
    >
      <div className="flex items-start gap-3">
        <BrandMark className="h-10 w-auto shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">Rezeptor als App</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {ios
              ? "Liegt auf dem Home-Bildschirm und öffnet ohne Adressleiste."
              : "Öffnet ohne Adressleiste und meldet neue Rezepte."}
          </p>
        </div>
        <IconButton label="Später" onClick={later}>
          <X className="size-5" />
        </IconButton>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <Button className="flex-1" loading={busy} onClick={() => void install()}>
          <Download className="size-4" />
          {ios ? "So geht es" : "Installieren"}
        </Button>
        <Button variant="secondary" onClick={later}>
          Später
        </Button>
      </div>

      <button
        type="button"
        onClick={never}
        className="tap-target mt-2 text-xs text-ink-soft underline-offset-4 transition hover:text-ink hover:underline"
      >
        Nicht mehr anzeigen
      </button>
    </section>
  );
}
