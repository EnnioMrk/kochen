/**
 * The genera a tag may belong to. One list decides three things: the prompt,
 * the validation of a model answer, and the reuse of an existing tag.
 * A genus states a question; the model picks the differentia inside it.
 * No example values live here: the model must find the words itself.
 */
export const TAG_GENERA = [
  { id: "anlass", label: "Anlass", meaning: "warum das Gericht auf dem Tisch steht" },
  { id: "aufwand", label: "Aufwand", meaning: "Zeit und Arbeit, die das Kochen kostet" },
  { id: "speisenart", label: "Speisenart", meaning: "die Rolle im Menü" },
  { id: "gerichtform", label: "Gerichtform", meaning: "die Gestalt des fertigen Gerichts" },
  { id: "kueche", label: "Küche", meaning: "die Herkunft des Rezepts" },
  { id: "kuechenstil", label: "Küchenstil", meaning: "die Richtung innerhalb einer Küche" },
  { id: "saettigung", label: "Sättigung", meaning: "wie schwer das Gericht liegt" },
  { id: "garmethode", label: "Garmethode", meaning: "wie die Hitze auf das Essen wirkt" },
  { id: "geraetebedarf", label: "Gerätebedarf", meaning: "das Gerät, das das Rezept verlangt oder ausschließt" },
  { id: "ernaehrungsform", label: "Ernährungsform", meaning: "was das Gericht auslässt oder worauf es aufbaut" },
  { id: "saison", label: "Saison", meaning: "die Jahreszeit des Rezepts" },
  { id: "haltbarkeit", label: "Haltbarkeit", meaning: "wie lange das Gericht hält" },
] as const;

export type TagGenus = (typeof TAG_GENERA)[number]["id"];

const IDS = new Set<string>(TAG_GENERA.map((genus) => genus.id));
const BY_LABEL = new Map<string, TagGenus>(
  TAG_GENERA.flatMap((genus) => [
    [genus.id, genus.id] as [string, TagGenus],
    [genus.label.toLowerCase(), genus.id] as [string, TagGenus],
  ]),
);

/** A genus id, a genus label or nothing. An unknown value is null. */
export function tagGenus(value: unknown): TagGenus | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (IDS.has(key)) return key as TagGenus;
  return BY_LABEL.get(key) ?? null;
}

const UMLAUTS: Record<string, string> = {
  ä: "ae", ö: "oe", ü: "ue", ß: "ss",
  é: "e", è: "e", ê: "e", á: "a", à: "a", í: "i", ó: "o", ú: "u", ñ: "n",
};

/** One tag name as the database and the filters see it. */
export function slugifyTag(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[äöüßéèêáàíóúñ]/g, (char) => UMLAUTS[char] ?? char)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** One tag name, folded for comparison but still readable. */
export function normalizeTagName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60);
}

export function tagGenusLabel(id: string): string {
  return TAG_GENERA.find((genus) => genus.id === id)?.label ?? id;
}

/** The rules block both providers put into their prompt. No examples inside. */
export function tagRulesText(): string {
  const lines = [
    "- Ein Tag ordnet das Gericht ein. Er beschreibt nicht seinen Inhalt.",
    "- Erlaubte Gattungen (genus). Jeder Tag nennt genau eine davon:",
    ...TAG_GENERA.map((genus) => `  - ${genus.label}: ${genus.meaning}`),
    "- In einer Gattung nennst du die unterscheidende Eigenschaft (differentia). Eine Untereigenschaft (sub-differentia) nur, wenn sie zusätzlich trennt.",
    "- Prüfe jeden Tag gegen alle Gattungen: beschreibt das Wort auch eine andere Gattung, dann beschreibt es keine von beiden. Wähle ein Wort, das nur zu seiner Gattung passt.",
    "- Keine Gattung erfinden. Kein Tag ohne Gattung.",
    "- Nie eine Zutat, ein einzelnes Lebensmittel, ein Markenname, eine Menge oder ein Nährwert als Tag.",
    "- Nie den Rezepttitel als Tag wiederholen. Ein Tag = eine Eigenschaft.",
    "- Jeder Tag trägt eine Sicherheit (confidence) von 0 bis 1: wie sicher das Rezept diese Eigenschaft wirklich hat.",
    "- Nimm nur Tags, die wirklich passen. Unter 0,6 gehört der Tag nicht zum Rezept. Passt keine Gattung, bleibt sie leer. Lieber wenige sichere Tags als viele schwache.",
    "- So viele Tags, wie Gattungen zutreffen. Klein geschrieben, deutsch, ohne Doppelung.",
  ];
  return lines.join("\n");
}
