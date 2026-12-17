/** MIME types a browser can record, best first. */
export const RECORDING_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

/** Choose the first recording type the browser supports. */
export function pickRecordingMime(isSupported: (type: string) => boolean): string | null {
  return RECORDING_MIME_TYPES.find((type) => isSupported(type)) ?? null;
}

/** Drop codec parameters: "audio/webm;codecs=opus" becomes "audio/webm". */
export function baseAudioType(type: string): string {
  return (type.split(";")[0] ?? "").trim().toLowerCase();
}

export function recordingExtension(type: string): string {
  switch (baseAudioType(type)) {
    case "audio/webm":
      return "webm";
    case "audio/ogg":
      return "ogg";
    case "audio/mp4":
    case "audio/m4a":
    case "audio/x-m4a":
      return "m4a";
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/wav":
    case "audio/x-wav":
      return "wav";
    default:
      return "webm";
  }
}

function two(value: number): string {
  return String(value).padStart(2, "0");
}

export function recordingFileName(type: string, now = new Date()): string {
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `sprachnotiz-${stamp}.${recordingExtension(type)}`;
}

/** Elapsed time on the recording screen: "0:07", "12:04". */
export function formatRecordingClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}

/** One German sentence for every microphone failure the browser reports. */
export function recordingErrorMessage(error: unknown): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Der Zugriff auf das Mikrofon wurde abgelehnt. Erlaube ihn in den Browsereinstellungen.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return "Kein Mikrofon gefunden.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Das Mikrofon wird gerade von einer anderen App benutzt.";
  }
  if (name === "AbortError") return "Die Aufnahme wurde abgebrochen.";
  return "Die Aufnahme konnte nicht gestartet werden. Bitte versuche es erneut.";
}
