import { describe, expect, it } from "vitest";
import { ApiError } from "./apiError";
import { errorText, limitDetailText } from "./errors";

const text = (code: string, status: number, detail?: unknown, message?: string) =>
  errorText(new ApiError(code, message ?? "Anfrage fehlgeschlagen.", status, detail));

describe("errorText", () => {
  it("names the cause and the next step for every stable code", () => {
    expect(text("unauthenticated", 401)).toContain("melde dich neu an");
    expect(text("not_member", 403)).toContain("Zugangsanfrage");
    expect(text("forbidden", 403)).toContain("keine Berechtigung");
    expect(text("not_found", 404)).toContain("lade die Seite neu");
    expect(text("rate_limited", 429)).toContain("warte eine Minute");
    expect(text("ai_unavailable", 503)).toContain("liegt nicht an dir");
    expect(text("extraction_failed", 422)).toContain("Foto oder Screenshot");
  });

  it("blames the server, not the person, when a gateway is away", () => {
    const message = text("internal", 502);
    expect(message).toContain("nicht erreichbar");
    expect(message).toContain("liegt nicht an dir");
  });

  it("offers a reference for an unexpected server failure", () => {
    const message = text("internal", 500, { ref: "ab12cd34" });
    expect(message).toContain("Fehler aufgetreten");
    expect(message).toContain("Referenz AB12CD34");
  });

  it("asks for a report when a server failure has no reference", () => {
    const message = text("internal", 500);
    expect(message).toContain("melde den Fehler dem Betreiber");
    expect(message).not.toContain("Referenz");
  });

  it("maps a validation detail code to German text", () => {
    expect(text("validation_failed", 400, "scheme_not_allowed")).toContain("http://");
    expect(text("validation_failed", 400, "already_confirmed")).toContain("schon gespeichert");
  });

  it("keeps a German sentence that the server wrote for the person", () => {
    const sentence = "Der Wunsch ist zu aufwändig. Formuliere ihn enger.";
    expect(text("validation_failed", 400, sentence)).toBe(sentence);
  });

  it("falls back to a clear sentence for a field list", () => {
    const issues = [{ path: "title", message: "Required" }];
    expect(text("validation_failed", 400, issues)).toContain("Angaben sind nicht gültig");
  });

  it("names the real limit and the real value", () => {
    expect(
      text("limit_exceeded", 413, { limit: "maxPhotoMb", allowed: 12, actual: 30 }),
    ).toBe("Erlaubt sind 12 MB je Datei. Deine Datei hat 30 MB.");
  });

  it("keeps a conflict sentence from the server", () => {
    expect(
      errorText(
        new ApiError("conflict", "Ein privates Rezept lässt sich nicht teilen.", 409),
      ),
    ).toBe("Ein privates Rezept lässt sich nicht teilen.");
  });

  it("turns a network TypeError into a connection hint", () => {
    const failure = new TypeError("Failed to fetch");
    expect(errorText(failure)).toContain("Verbindung");
  });

  it("keeps a German message of a normal error", () => {
    expect(errorText(new Error("Die Datei konnte nicht gelesen werden."))).toBe(
      "Die Datei konnte nicht gelesen werden.",
    );
  });

  it("never returns raw text for an unknown status", () => {
    const message = text("http_518", 518, undefined, "Internal Server Error");
    expect(message).toContain("Fehler aufgetreten");
    expect(message).not.toContain("Internal Server Error");
  });

  it("answers an unknown failure with a next step", () => {
    expect(errorText(null)).toContain("versuche es erneut");
  });
});

describe("limitDetailText", () => {
  it("reads the photo count", () => {
    expect(limitDetailText({ limit: "maxPhotos", allowed: 10, actual: 12 })).toBe(
      "Erlaubt sind 10 Fotos. Du hast 12 ausgewählt.",
    );
  });

  it("returns null when the detail is not a limit", () => {
    expect(limitDetailText("irgendwas")).toBeNull();
    expect(limitDetailText({ limit: "unknown" })).toBeNull();
  });
});
