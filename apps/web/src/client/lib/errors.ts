import { ApiError } from "./apiError";

/**
 * German text for every failure a person can see.
 *
 * Each message names the cause and the next step. Raw server text, English
 * browser text and HTTP codes stay out of the interface. A 5xx answer is
 * never blamed on the user.
 */

const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

export const CONNECTION =
  "Die Anfrage hat den Server nicht erreicht. Prüfe deine Verbindung und versuche es erneut.";

const SERVER_DOWN =
  "Der Server ist gerade nicht erreichbar. Das liegt nicht an dir. Bitte versuche es in einer Minute erneut.";

const FALLBACK =
  "Etwas ist schiefgelaufen. Bitte versuche es erneut. Wenn es wieder passiert, lade die Seite neu.";

/** Detail codes the server sends in `detail`. */
const DETAIL_TEXT: Record<string, string> = {
  invalid_json: "Die Anfrage war nicht lesbar. Bitte lade die Seite neu und versuche es erneut.",
  url_missing: "Bitte gib einen Link ein.",
  url_invalid: "Der Link ist keine gültige Adresse.",
  scheme_not_allowed: "Der Link muss mit http:// oder https:// beginnen.",
  text_missing: "Bitte gib einen Text ein.",
  files_missing: "Bitte wähle eine Datei aus.",
  already_confirmed: "Dieser Entwurf wurde schon gespeichert. Lade die Seite neu, um ihn zu sehen.",
  self_invite: "Das ist dein eigener Einladungslink. Bitte teile den Link mit einer anderen Person.",
  bad_request_id: "Die Anfrage gilt nicht mehr. Lade die Seite neu und versuche es erneut.",
  invalid_stars: "Die Bewertung muss zwischen 1 und 5 Sternen liegen.",
  recipe_has_no_parent: "Das Rezept hat keine Vorlage, von der es abstammen kann.",
  file_too_large: "Die Datei ist zu groß. Bitte verkleinere sie.",
  timer_too_long: "Der Timer darf höchstens 24 Stunden laufen.",
  platform: "Diese Plattform gibt es nicht. Bitte lade die Seite neu.",
  maxPhotos: "Die Anzahl der Fotos ist ungültig. Bitte setze mindestens ein Foto.",
};

/**
 * Read the message from a `detail` value: a known code, or a full German
 * sentence that the server wrote for the person.
 */
function detailText(detail: unknown): string | null {
  if (typeof detail !== "string") return null;
  const mapped = DETAIL_TEXT[detail];
  if (mapped) return mapped;
  const text = detail.trim();
  if (text.includes(" ") && text.length > 12) return text;
  return null;
}

/** Turn a `limit_exceeded` detail into a sentence with the real values. */
export function limitDetailText(detail: unknown): string | null {
  if (typeof detail === "string") return DETAIL_TEXT[detail] ?? null;
  if (!detail || typeof detail !== "object") return null;
  const values = detail as { limit?: unknown; allowed?: unknown; actual?: unknown };
  const allowed = typeof values.allowed === "number" ? values.allowed : null;
  const actual = typeof values.actual === "number" ? values.actual : null;
  if (allowed === null) return null;
  switch (values.limit) {
    case "maxPhotos":
      return `Erlaubt sind ${allowed} Fotos. Du hast ${actual ?? "zu viele"} ausgewählt.`;
    case "maxPhotoMb":
      return `Erlaubt sind ${number.format(allowed)} MB je Datei. Deine Datei hat ${actual !== null ? number.format(actual) : "mehr"} MB.`;
    case "maxTotalMb":
      return `Erlaubt sind ${number.format(allowed)} MB insgesamt. Deine Auswahl hat ${actual !== null ? number.format(actual) : "mehr"} MB.`;
    default:
      return null;
  }
}

/** The short reference that the server logged with an unexpected failure. */
function reference(detail: unknown): string | null {
  if (!detail || typeof detail !== "object" || !("ref" in detail)) return null;
  const ref = (detail as { ref?: unknown }).ref;
  if (typeof ref !== "string") return null;
  return ref.trim().toUpperCase() || null;
}

function internalText(error: ApiError): string {
  const ref = reference(error.detail);
  const base = "Auf dem Server ist ein Fehler aufgetreten. Bitte versuche es erneut.";
  return ref
    ? `${base} Wenn es wieder passiert, melde den Fehler dem Betreiber und nenne die Referenz ${ref}.`
    : `${base} Wenn es wieder passiert, melde den Fehler dem Betreiber.`;
}

/** A server message that is already written for the person. */
function serverText(error: ApiError): string | null {
  const text = error.message.trim();
  if (!text || text === "Anfrage fehlgeschlagen." || text === "Internal Server Error") return null;
  if (/^[a-z0-9_:-]+$/.test(text)) return null;
  return text;
}

function statusText(status: number | null): string | null {
  if (status === 401) return "Deine Sitzung ist abgelaufen. Bitte melde dich neu an.";
  if (status === 403) return "Du hast keine Berechtigung für diese Aktion.";
  if (status === 404) return "Der Eintrag ist nicht mehr vorhanden. Bitte lade die Seite neu.";
  if (status === 408 || status === 504) return SERVER_DOWN;
  if (status === 413) return "Die Datei ist zu groß. Bitte verkleinere sie.";
  if (status === 429) {
    return "Zu viele Anfragen in kurzer Zeit. Bitte warte eine Minute und versuche es erneut.";
  }
  if (status !== null && status >= 500) {
    return "Auf dem Server ist ein Fehler aufgetreten. Bitte versuche es erneut. Wenn es wieder passiert, melde den Fehler dem Betreiber.";
  }
  return null;
}

function offline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function apiErrorText(error: ApiError): string {
  const status = error.status > 0 ? error.status : null;

  // No status and the browser says it is offline: the request never left.
  if (offline() && status === null) return CONNECTION;
  // A gateway that is away is never the fault of the person.
  if (status !== null && status >= 502 && status <= 504) return SERVER_DOWN;

  switch (error.code) {
    case "cancelled":
      return "Die Anfrage wurde abgebrochen. Bitte versuche es erneut.";
    case "network":
    case "timeout":
      return CONNECTION;
    case "server_unavailable":
    case "media_unavailable":
      return SERVER_DOWN;
    case "unauthenticated":
      return "Deine Sitzung ist abgelaufen. Bitte melde dich neu an.";
    case "forbidden":
      return "Du hast keine Berechtigung für diese Aktion. Bitte frage den Betreiber, wenn du sie brauchst.";
    case "not_member":
      return "Dein Konto hat noch keinen Zugang. Bitte stelle eine Zugangsanfrage und lade die Seite danach neu.";
    case "not_found":
      return "Der Eintrag ist nicht mehr vorhanden. Vielleicht wurde er gelöscht. Bitte lade die Seite neu.";
    case "validation_failed":
      return detailText(error.detail) ?? "Die Angaben sind nicht gültig. Prüfe sie und versuche es erneut.";
    case "limit_exceeded":
      return (
        limitDetailText(error.detail) ??
        "Die Grenze wurde überschritten. Bitte verkleinere die Auswahl und versuche es erneut."
      );
    case "ai_unavailable":
      return "Der KI-Dienst ist gerade nicht erreichbar. Das liegt nicht an dir. Bitte versuche es in ein paar Minuten erneut.";
    case "rate_limited":
      return "Zu viele Anfragen in kurzer Zeit. Bitte warte eine Minute und versuche es erneut.";
    case "busy":
      return "Gerade nutzen viele die Suche. Bitte versuche es in einem Moment erneut.";
    case "extraction_failed":
      return "Das Rezept konnte nicht erkannt werden. Versuche es mit einem Foto oder Screenshot.";
    case "conflict":
      return serverText(error) ?? "Das kollidiert mit einem vorhandenen Eintrag. Bitte lade die Seite neu.";
    case "storage_rejected":
      return "Der Speicher hat den Upload abgelehnt. Bitte melde das dem Betreiber.";
    case "upload_link_expired":
      return "Der Upload-Link ist abgelaufen. Bitte starte den Upload neu.";
    case "tool_missing":
      return "Für diesen Import fehlt auf dem Server ein Werkzeug. Bitte melde das dem Betreiber.";
    case "internal":
      return internalText(error);
    default:
      if (offline()) return CONNECTION;
      return statusText(status) ?? FALLBACK;
  }
}

/**
 * One message for every failure. Use it in toasts and inline error blocks.
 *
 * Rules:
 * - the text names the cause and what to do next;
 * - raw English text and HTTP status codes do not reach the person;
 * - a failed request with no answer blames the connection only when the
 *   browser is offline, a timeout fired, or the status is zero.
 */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) return apiErrorText(error);

  if (error instanceof Error) {
    if (error.name === "AbortError") return "Die Anfrage wurde abgebrochen. Bitte versuche es erneut.";
    // fetch rejects with a TypeError when no response ever arrived (DNS,
    // offline, TLS). Its message is English and must not be shown.
    if (error.name === "TypeError" || error.name === "TimeoutError") return CONNECTION;
    if (offline()) return CONNECTION;
    return error.message.trim() || FALLBACK;
  }

  // Some libraries reject with a plain object that carries a text.
  if (error && typeof error === "object" && "message" in error) {
    const text = (error as { message?: unknown }).message;
    if (typeof text === "string" && text.trim()) return text.trim();
  }

  return offline() ? CONNECTION : FALLBACK;
}
