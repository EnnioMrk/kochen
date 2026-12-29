import { ApiError } from "./apiError";
import { CONNECTION } from "./errors";
import { clearToken, logout as platformLogout, PlatformError, platformToken } from "./platform";
import { clearOfflineCaches } from "./sw";

export { ApiError } from "./apiError";

const DEV_TOKEN_KEY = "rezeptor.devToken";

export function devToken(): string {
  return localStorage.getItem(DEV_TOKEN_KEY) ?? "dev:local:local@test:Test";
}

export function setDevToken(value: string): void {
  localStorage.setItem(DEV_TOKEN_KEY, value);
}

export async function authToken(force = false): Promise<string> {
  if (import.meta.env.DEV) {
    const dev = localStorage.getItem(DEV_TOKEN_KEY);
    if (dev) return dev;
  }
  try {
    return await platformToken(force);
  } catch (error) {
    if (error instanceof PlatformError) {
      /* No answer and the browser says it is offline: the request never left.
         A sign-in screen cannot help there, so name the connection. */
      const reachable = typeof navigator === "undefined" || navigator.onLine !== false;
      const code =
        error.status === 401 || error.status === 403
          ? "unauthenticated"
          : error.status === 0 && !reachable
            ? "network"
            : "internal";
      throw new ApiError(code, error.message, error.status || 503);
    }
    throw error;
  }
}

export async function logout(): Promise<void> {
  clearToken();
  clearOfflineCaches();
  await platformLogout().catch(() => undefined);
}

type ApiOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  linkToken?: string | null;
  raw?: boolean;
  retry?: boolean;
  /** A public share link has no member session. Send no bearer token. */
  anonymous?: boolean;
};

function linkTokenFor(path: string): string | null {
  const match = path.match(/^\/api\/recipes\/([0-9a-f-]{36})/i);
  if (!match?.[1]) return null;
  return sessionStorage.getItem(`rezeptor.link:${match[1]}`);
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!options.anonymous) {
    const token = await authToken();
    headers.set("authorization", `Bearer ${token}`);
  }
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }
  const link = options.linkToken ?? linkTokenFor(path);
  if (link) headers.set("x-link-token", link);

  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      body:
        options.body === undefined
          ? undefined
          : options.body instanceof FormData
            ? options.body
            : JSON.stringify(options.body),
    });
  } catch {
    /* No answer arrived: the connection is away or the request timed out.
       An English `TypeError` must not reach the screen. */
    throw new ApiError("network", CONNECTION, 0);
  }

  if (response.status === 401 && !options.retry && !options.anonymous) {
    clearToken();
    return api<T>(path, { ...options, retry: true });
  }

  /* A grant can land while this tab holds a token that was minted before it.
     The old token answers `not_member`. Drop it and ask once for a new one,
     or the gate retries the same stale token without end. */
  if (response.status === 403 && !options.retry && !options.anonymous) {
    const refused = (await response.clone().json().catch(() => null)) as
      | { ok?: boolean; code?: string }
      | null;
    if (refused?.ok === false && refused.code === "not_member") {
      clearToken();
      return api<T>(path, { ...options, retry: true });
    }
  }

  if (options.raw) {
    if (!response.ok) throw new ApiError("http_" + response.status, "Anfrage fehlgeschlagen.", response.status);
    return response as unknown as T;
  }

  const data = (await response.json().catch(() => null)) as
    | { ok: true; data: T }
    | { ok: false; error: string; code: string; detail?: unknown }
    | null;

  if (!response.ok || !data || data.ok === false) {
    const code = data && data.ok === false ? data.code : "internal";
    const message = data && data.ok === false ? data.error : "Anfrage fehlgeschlagen.";
    throw new ApiError(code, message, response.status, data && data.ok === false ? data.detail : undefined);
  }
  return data.data;
}

export const qk = {
  me: ["me"] as const,
  recipes: (scope: string) => ["recipes", scope] as const,
  recipe: (id: string) => ["recipe", id] as const,
  sharedRecipe: (id: string) => ["shared-recipe", id] as const,
  recipeSource: (id: string) => ["recipe-source", id] as const,
  recipePicker: ["recipe-picker"] as const,
  comments: (id: string) => ["comments", id] as const,
  diff: (id: string) => ["diff", id] as const,
  tags: (q: string) => ["tags", q] as const,
  friends: ["friends"] as const,
  friendsOverview: ["friends-overview"] as const,
  friendSuggestions: ["friend-suggestions"] as const,
  friendRequests: ["friend-requests"] as const,
  peopleSearch: (q: string) => ["people-search", q] as const,
  profile: (id: string) => ["profile", id] as const,
  notifications: ["notifications"] as const,
  limits: ["limits"] as const,
  settings: ["settings"] as const,
  job: (id: string) => ["job", id] as const,
  importJob: (id: string) => ["import-job", id] as const,
  search: (q: string) => ["search", q] as const,
  favorites: ["favorites"] as const,
  trash: ["trash"] as const,
  platformCredentials: ["admin", "platforms"] as const,
  accessInvite: ["access-invite"] as const,
  invitedAccess: ["admin", "invited-access"] as const,
  adminPeople: (q: string) => ["admin", "people", q] as const,
  adminPerson: (id: string) => ["admin", "person", id] as const,
};

/** A member opens the door for a new account. The code is single use. */
export function redeemAccessInvite(code: string): Promise<{ granted: boolean; alreadyMember?: boolean }> {
  return api("/api/access-invites/redeem", { method: "POST", body: { code } });
}
