import type { Context } from "hono";
import type { ErrorCode } from "@rezeptor/contracts";

const GERMAN: Record<string, string> = {
  unauthenticated: "Deine Sitzung ist abgelaufen. Bitte melde dich neu an.",
  not_member: "Dein Konto hat noch keinen Zugang. Bitte stelle eine Zugangsanfrage.",
  forbidden: "Du hast keine Berechtigung für diese Aktion. Bitte frage den Betreiber, wenn du sie brauchst.",
  not_found: "Das gibt es nicht mehr. Vielleicht wurde es gelöscht. Bitte lade die Seite neu.",
  validation_failed: "Die Eingabe ist nicht gültig. Bitte prüfe die Angaben.",
  limit_exceeded: "Die Grenze wurde überschritten. Bitte verkleinere die Auswahl.",
  ai_unavailable: "Der KI-Dienst ist gerade nicht erreichbar. Bitte versuche es in ein paar Minuten erneut.",
  rate_limited: "Zu viele Anfragen in kurzer Zeit. Bitte warte eine Minute und versuche es erneut.",
  busy: "Gerade nutzen viele die Suche. Bitte versuche es in einem Moment erneut.",
  extraction_failed: "Das Rezept konnte nicht erkannt werden. Bitte versuche es mit einem Foto oder Screenshot.",
  conflict: "Das kollidiert mit einem vorhandenen Eintrag. Bitte lade die Seite neu.",
  internal: "Auf dem Server ist ein Fehler aufgetreten. Bitte versuche es erneut.",
};

/**
 * A short reference for an unexpected failure. It is logged with the error and
 * sent to the person, so a report can be matched to the log line.
 */
function failureRef(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
}

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message?: string,
    readonly detail?: unknown,
  ) {
    super(message ?? GERMAN[code] ?? GERMAN.internal!);
    this.name = "ApiError";
  }
}

export const unauthenticated = () => new ApiError("unauthenticated", 401);
export const notMember = () => new ApiError("not_member", 403);
export const forbidden = () => new ApiError("forbidden", 403);
export const notFound = () => new ApiError("not_found", 404);
export const invalid = (detail?: unknown) =>
  new ApiError("validation_failed", 400, undefined, detail);
export const conflict = (message?: string) => new ApiError("conflict", 409, message);
export const limitExceeded = (detail?: unknown) =>
  new ApiError("limit_exceeded", 413, undefined, detail);
export const aiUnavailable = () => new ApiError("ai_unavailable", 503);
export const rateLimited = () => new ApiError("rate_limited", 429);

export function ok<T>(c: Context, data: T, status = 200) {
  return c.json({ ok: true as const, data }, status as 200);
}

export function errorResponse(error: unknown, c: Context) {
  if (error instanceof ApiError) {
    return c.json(
      { ok: false as const, error: error.message, code: error.code, ...(error.detail ? { detail: error.detail } : {}) },
      error.status as 400,
    );
  }
  const message = error instanceof Error ? error.message : "unknown";
  const ref = failureRef();
  console.error(
    JSON.stringify({
      level: "error",
      ref,
      message,
      stack: error instanceof Error ? error.stack : undefined,
    }),
  );
  return c.json(
    { ok: false as const, error: GERMAN.internal!, code: "internal", detail: { ref } },
    500,
  );
}
