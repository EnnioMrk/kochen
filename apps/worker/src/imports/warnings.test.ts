import { describe, expect, it } from "vitest";
import { germanWarnings } from "./warnings";

describe("warning text", () => {
  it("names a stated yield range in German", () => {
    expect(germanWarnings(["portionen_bereich:6–8"])).toEqual([
      "Die Quelle nennt 6–8 Portionen. Übernommen ist die untere Zahl.",
    ]);
  });

  it("names every weak-draft code", () => {
    const text = germanWarnings([
      "zutaten_ohne_menge",
      "uebersetzung_fehlt",
      "quelle_schwach",
      "tags_failed",
      "kein_rezept_gefunden",
    ]);
    expect(text).toHaveLength(5);
    expect(text.every((line) => line.length > 20)).toBe(true);
  });
});
