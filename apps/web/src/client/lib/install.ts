/**
 * Install prompt state for the PWA. The browser fires `beforeinstallprompt`
 * early and once; main.tsx imports this module so the event is not missed.
 */

export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferred: InstallPromptEvent | null = null;
let installedThisSession = false;
/** The browser allows one prompt per page load. After a cancel it is gone. */
let promptSpent = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // The browser hides its own banner. The install page owns the button.
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installedThisSession = true;
    emit();
  });
}

export function subscribeInstall(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while the browser offers a programmatic install prompt. */
export function installPromptAvailable(): boolean {
  return deferred !== null;
}

/** True when the page already runs as the installed app. */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const navigatorStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const media = typeof window.matchMedia === "function"
    ? window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches
    : false;
  return navigatorStandalone || media;
}

export function wasInstalledThisSession(): boolean {
  return installedThisSession;
}

/**
 * True after the browser showed its install window once on this page load.
 * A cancel spends it: only a reload brings the window back.
 */
export function wasPromptSpent(): boolean {
  return promptSpent;
}

/** iOS and iPadOS never fire the prompt; the page shows Safari steps there. */
export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const touchMac = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || touchMac;
}

/* ---------------------------------------------------- where the page runs */

/**
 * The apps that open a shared link in their own browser. None of them can add
 * a page to the home screen, so the page names the app and sends the person to
 * a real browser. The tokens are the ones the apps put into the user agent.
 */
const APP_BROWSERS: Array<[RegExp, string]> = [
  [/Instagram/i, "Instagram"],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, "Facebook"],
  [/Messenger/i, "Messenger"],
  [/WhatsApp/i, "WhatsApp"],
  [/\bLine\//i, "LINE"],
  [/Snapchat/i, "Snapchat"],
  [/musical_ly|BytedanceWebview|TikTok/i, "TikTok"],
  [/Twitter/i, "X"],
  [/Telegram/i, "Telegram"],
  [/LinkedInApp/i, "LinkedIn"],
  [/Pinterest/i, "Pinterest"],
  [/GSA\//, "die Google-App"],
];

/** The app whose browser shows the page, or null for a real browser. */
export function inAppBrowser(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const app = APP_BROWSERS.find(([pattern]) => pattern.test(ua));
  if (app) return app[1];
  // A plain Android WebView, left over from an app that sets no token.
  if (/; wv\)/.test(ua)) return "einer App";
  return null;
}

/**
 * An iOS browser that is not Safari. Only Safari adds a page to the home
 * screen, so the page shows the way over to Safari instead of steps that
 * cannot work there.
 */
export function otherIosBrowser(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const known: Array<[RegExp, string]> = [
    [/CriOS/, "Chrome"],
    [/EdgiOS/, "Edge"],
    [/FxiOS/, "Firefox"],
    [/OPiOS/, "Opera"],
    [/Brave/, "Brave"],
  ];
  const hit = known.find(([pattern]) => pattern.test(ua));
  return hit ? hit[1] : null;
}

/**
 * The major iOS version when the user agent tells it. Safari 26 moved the
 * Share button into the page menu and hid the home screen entry behind "More".
 * iPadOS reports a Mac token, so Safari's own version is the fallback. Null
 * means unknown, and the page then shows the steps that cover every layout.
 */
export function iosMajorVersion(): number | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const os = ua.match(/OS (\d+)[._]\d+/);
  if (os) return Number(os[1]);
  if (!isIosDevice()) return null;
  const version = ua.match(/Version\/(\d+)\./);
  return version ? Number(version[1]) : null;
}

export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const event = deferred;
  if (!event) return "unavailable";
  // The prompt can be used one time only.
  deferred = null;
  promptSpent = true;
  emit();
  await event.prompt();
  const choice = await event.userChoice.catch(() => null);
  return choice?.outcome === "accepted" ? "accepted" : "dismissed";
}
