/** German text for the warning codes that `normalizeDraft` emits. */
const WARNING_MESSAGES: Record<string, string> = {
  titel_fehlt: "Der Titel fehlt. Bitte ergänze ihn.",
  zu_viele_zutaten: "Es wurden nur die ersten 200 Zutaten übernommen.",
  zu_viele_schritte: "Es wurden nur die ersten 100 Schritte übernommen.",
  kein_rezept_gefunden: "Auf der Quelle war kein vollständiges Rezept erkennbar.",
  schema_reparatur: "Einige Felder konnten nicht gelesen werden. Bitte prüfe das Rezept.",
  zutaten_ohne_menge:
    "Die Quelle nennt Mengen, aber sie fehlen im Entwurf. Bitte ergänze die Mengen je Zutat.",
  uebersetzung_fehlt: "Der Entwurf ist nicht auf Deutsch. Bitte übersetze Titel, Zutaten und Schritte.",
  tags_failed: "Die Tags konnten nicht erzeugt werden. Bitte füge sie von Hand hinzu.",
  quelle_schwach:
    "Die Quelle war nur dünn lesbar. Bitte prüfe Zutaten und Schritte gegen die Originalseite.",
};

function germanWarning(code: string): string {
  const known = WARNING_MESSAGES[code];
  if (known) return known;
  if (code.startsWith("feld:")) return "Ein Feld konnte nicht gelesen werden.";
  if (code.startsWith("portionen_bereich:")) {
    const span = code.slice("portionen_bereich:".length);
    return `Die Quelle nennt ${span} Portionen. Übernommen ist die untere Zahl.`;
  }
  // Already human-readable (a prepared-source warning).
  if (/[A-ZÄÖÜ\s]/.test(code)) return code;
  return "Ein Teil der Quelle konnte nicht gelesen werden.";
}

export function germanWarnings(codes: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const code of codes) {
    if (!code) continue;
    const text = germanWarning(code);
    if (seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

export const SCREENSHOT_WARNING =
  "Bitte lade einen Screenshot des Rezepts hoch oder ergänze die Angaben von Hand.";
