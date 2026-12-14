/**
 * The question "Rezeptor als App?" that greets a visitor.
 *
 * Two answers keep it quiet: „Später" for the rest of the visit, and „Nicht
 * mehr anzeigen" for good. Both live on the device, not on the account, so a
 * visitor without an account can answer them too.
 */

const NEVER_KEY = "rezeptor.installPrompt.never.v1";
const LATER_KEY = "rezeptor.installPrompt.later.v1";

function store(kind: "local" | "session"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    // A browser with storage off must not break the page.
    return null;
  }
}

function read(kind: "local" | "session", key: string): boolean {
  try {
    return store(kind)?.getItem(key) === "1";
  } catch {
    return false;
  }
}

function write(kind: "local" | "session", key: string): void {
  try {
    store(kind)?.setItem(key, "1");
  } catch {
    /* the answer is a comfort; a full disk changes nothing else */
  }
}

/** True after „Nicht mehr anzeigen". */
export function installPromptSilenced(): boolean {
  return read("local", NEVER_KEY);
}

/** True after „Später" in this visit. */
export function installPromptPostponed(): boolean {
  return read("session", LATER_KEY);
}

/** True while either answer stands. */
export function installPromptDismissed(): boolean {
  return installPromptSilenced() || installPromptPostponed();
}

/** Hides the question until the visit ends. */
export function postponeInstallPrompt(): void {
  write("session", LATER_KEY);
}

/** Hides the question for good. */
export function silenceInstallPrompt(): void {
  write("local", NEVER_KEY);
}

export type InstallPromptFacts = {
  /** The browser fired `beforeinstallprompt` and holds its window. */
  offered: boolean;
  /** The page already runs as the installed app. */
  standalone: boolean;
  /** The browser installed the app during this page load. */
  installed: boolean;
  /** The page opened inside another app, such as Instagram. */
  inApp: boolean;
  ios: boolean;
  /** An iOS browser other than Safari: it cannot add a page to the home screen. */
  iosOtherBrowser: boolean;
};

/**
 * True when the person can act on the question.
 *
 * Chrome, Edge and the rest of Android and desktop offer their install window,
 * and the card asks before the window opens. Safari on iOS offers no window,
 * so the card leads to the steps that do the job there. A browser without
 * either path gets no card; the install page stays the way in.
 */
export function shouldAskToInstall(facts: InstallPromptFacts): boolean {
  if (facts.standalone || facts.installed || facts.inApp) return false;
  if (facts.ios) return !facts.iosOtherBrowser;
  return facts.offered;
}

/**
 * True on the screens where the question belongs. The install page answers it
 * already, and cooking, printing, the share target and an invite link each
 * have one job that a card would interrupt.
 */
export function installPromptAllowedOn(pathname: string): boolean {
  if (pathname === "/installieren" || pathname === "/app") return false;
  if (/\/kochen\/?$/.test(pathname) || /\/drucken\/?$/.test(pathname)) return false;
  if (pathname === "/teilen" || pathname.startsWith("/teilen/")) return false;
  if (pathname.startsWith("/e/")) return false;
  return true;
}
