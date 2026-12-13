/**
 * The ennio.vip account API.
 *
 * The project page speaks to it with the shared `ennio_session` cookie
 * (SameSite=Lax, Domain=.ennio.vip). The browser does not need the platform
 * overlay: this module draws the German gate and asks the platform for a
 * project token. The password goes straight to api.ennio.vip and is never
 * stored here.
 */

const BASE = (import.meta.env.VITE_PLATFORM_ORIGIN as string | undefined) ?? "https://api.ennio.vip";
export const PROJECT = "kochen";

export type PlatformUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  projects: string[];
  /** False until the person typed the code from the confirmation mail. */
  emailVerified?: boolean;
};

export type AccessRequest = {
  id: string;
  projectId: string;
  projectSlug: string | null;
  status: string;
  message: string;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export type AccessState = {
  projects: string[];
  requests: AccessRequest[];
};

/**
 * The request that decides this gate. A pending one wins over an older answer,
 * so a second request never hides the one still on the table.
 */
export function requestFor(requests: AccessRequest[], slug: string): AccessRequest | null {
  const mine = requests
    .filter((request) => request.projectSlug === slug)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return mine.find((request) => request.status === "pending") ?? mine[0] ?? null;
}

export class PlatformError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/v1${path}`, {
      ...init,
      credentials: "include",
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new PlatformError(0, "Der Kontodienst ist nicht erreichbar. Prüfe deine Verbindung.");
  }
  type Envelope = { ok?: boolean; data?: T; error?: string; code?: string };
  let payload: Envelope | null = null;
  try {
    payload = (await response.json()) as Envelope;
  } catch {
    payload = null;
  }
  if (!response.ok || !payload?.ok) {
    throw new PlatformError(
      response.status,
      germanFor(response.status, payload?.code, payload?.error),
      payload?.code,
    );
  }
  return payload.data as T;
}

function germanFor(status: number, code?: string, message?: string): string {
  const known = codeMessage(code, message);
  if (known) return known;
  /* The platform names its password rule in plain English. Use the number,
     never the English sentence. */
  const needed = (message ?? "").match(/at least (\d+) characters/i)?.[1];
  if (needed) return `Das Passwort braucht mindestens ${needed} Zeichen.`;
  if (status === 401) return "E-Mail oder Passwort stimmen nicht. Bitte prüfe die Angaben.";
  if (status === 403) return "Dieses Konto hat noch keinen Zugang. Bitte stelle eine Zugangsanfrage.";
  if (status === 409) return "Für diese Adresse gibt es schon ein Konto. Melde dich an.";
  if (status === 429) return "Zu viele Versuche in kurzer Zeit. Bitte warte eine Minute und versuche es erneut.";
  if (status === 400) return "Die Angaben wurden nicht angenommen. Bitte prüfe E-Mail-Adresse und Passwort.";
  if (status >= 500) {
    return "Der Kontodienst ist gerade nicht erreichbar. Das liegt nicht an dir. Bitte versuche es in einer Minute erneut.";
  }
  return "Der Kontodienst hat die Anfrage abgelehnt. Bitte versuche es erneut.";
}

/** German for the codes of the confirmation flow. The platform speaks English. */
export function codeMessage(code?: string, message?: string): string | null {
  if (code === "unauthorized") return "E-Mail oder Passwort stimmen nicht.";
  if (code === "conflict") return "Für diese Adresse gibt es schon ein Konto. Melde dich an.";
  if (code === "email_unverified") return "Bestätige zuerst deine E-Mail-Adresse.";
  if (code === "cooldown") return "Warte eine Minute, bevor du eine neue E-Mail anforderst.";
  if (code === "no_code") return "Es liegt kein Code vor. Fordere eine neue E-Mail an.";
  if (code === "code_spent") return "Der Code ist verbraucht. Fordere eine neue E-Mail an.";
  if (code === "code_wrong") {
    const left = Number((message ?? "").match(/\d+/)?.[0]);
    if (!Number.isFinite(left) || left <= 0) return "Der Code stimmt nicht.";
    return `Der Code stimmt nicht. Noch ${left} ${left === 1 ? "Versuch" : "Versuche"}.`;
  }
  return null;
}

export function login(email: string, password: string): Promise<{ user: PlatformUser }> {
  return call("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export function signup(email: string, password: string, name: string): Promise<{ user: PlatformUser }> {
  return call("/auth/signup", { method: "POST", body: JSON.stringify({ email, password, name }) });
}

export function session(): Promise<{ user: PlatformUser | null }> {
  return call("/auth/session");
}

/** The four digits from the confirmation mail. */
export function verifyCode(code: string): Promise<{ verified: boolean; alreadyVerified?: boolean }> {
  return call("/auth/verify/code", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

/** A fresh code. The older mail stops working. */
export function resendVerification(): Promise<{
  sent: boolean;
  alreadyVerified?: boolean;
  devCode?: string;
}> {
  return call("/auth/verify/request", { method: "POST" });
}

export function logout(): Promise<{ signedOut: boolean }> {
  return call("/auth/logout", { method: "POST" });
}

export function requestAccess(message: string): Promise<unknown> {
  return call("/access/requests", {
    method: "POST",
    body: JSON.stringify({ slug: PROJECT, message: message.slice(0, 1000) }),
  });
}

export function accessState(): Promise<AccessState> {
  return call("/auth/access");
}

export type AccessPushKey = { publicKey: string; enabled: boolean };

/** The VAPID key for this browser's one notification about the access. */
export function accessPushKey(): Promise<AccessPushKey> {
  return call("/access/push/key");
}

export function subscribeAccessPush(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}): Promise<unknown> {
  return call("/access/push", {
    method: "POST",
    body: JSON.stringify({ slug: PROJECT, ...input }),
  });
}

export function unsubscribeAccessPush(endpoint: string): Promise<unknown> {
  return call("/access/push", {
    method: "DELETE",
    body: JSON.stringify({ endpoint }),
  });
}

/* --------------------------------------------------------------- token ---- */

const TOKEN_KEY = "rezeptor.platformToken";
/** The last token also lives in local storage: an installed app that starts
    without a network has no session storage and still needs an identity to
    read its stored answers. Sign-out drops this copy. */
const OFFLINE_TOKEN_KEY = "rezeptor.platformToken.offline";
let memory: { token: string; at: number } | null = null;
/** One exchange at a time. A burst of 401s must not send many token calls. */
let exchange: Promise<string> | null = null;

function parse(raw: string | null): { token: string; at: number } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { token: string; at: number };
    if (typeof parsed.token !== "string" || typeof parsed.at !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function stored(): { token: string; at: number } | null {
  if (memory) return memory;
  let entry: { token: string; at: number } | null = null;
  try {
    entry = parse(sessionStorage.getItem(TOKEN_KEY));
  } catch {
    // Private mode may refuse session storage.
  }
  if (!entry) {
    try {
      entry = parse(localStorage.getItem(OFFLINE_TOKEN_KEY));
    } catch {
      // Private mode may refuse local storage.
    }
  }
  memory = entry;
  return entry;
}

function remember(entry: { token: string; at: number }): void {
  memory = entry;
  try {
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify(entry));
  } catch {
    // Private mode may refuse storage; memory still works for this tab.
  }
  try {
    localStorage.setItem(OFFLINE_TOKEN_KEY, JSON.stringify(entry));
  } catch {
    // The local copy is only for an offline start.
  }
}

export function clearToken(): void {
  memory = null;
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Nothing to clear when storage is refused.
  }
  try {
    localStorage.removeItem(OFFLINE_TOKEN_KEY);
  } catch {
    // Nothing to clear when storage is refused.
  }
}

function offline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** One project token, cached for four minutes. The platform token lives five. */
export async function platformToken(force = false): Promise<string> {
  const cached = stored();
  if (!force && cached && Date.now() - cached.at < 4 * 60 * 1000) return cached.token;
  /* Without a network there is no exchange. The stored token keeps the
     identity for the cached answers; the server sees it again online. */
  if (offline()) {
    if (cached) return cached.token;
    throw new PlatformError(0, "Der Kontodienst ist nicht erreichbar. Prüfe deine Verbindung.");
  }
  if (exchange) return exchange;
  exchange = call<{ token: string; expiresIn: number }>(
    `/auth/token?aud=${encodeURIComponent(PROJECT)}`,
  )
    .then((data) => {
      const entry = { token: data.token, at: Date.now() };
      remember(entry);
      return data.token;
    })
    .finally(() => {
      exchange = null;
    });
  return exchange;
}
